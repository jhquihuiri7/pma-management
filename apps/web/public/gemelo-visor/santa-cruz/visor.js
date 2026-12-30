
(async function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const atlas = window.ATLAS;
  // El archivo reúne cuatro visores: el que no está a la vista no dibuja ni consulta datos
  const marco=(()=>{ try { return window.frameElement; } catch { return null; } })();
  const oculta=()=>Boolean(marco?.hidden) || !innerWidth || !innerHeight;
  const cfg = atlas.cfg, HX = cfg.medioX, HZ = cfg.medioZ;
  const [west, south, east, north] = atlas.bounds;
  const midX = (west + east) / 2, midY = (south + north) / 2;
  const width = (east - west) / 1000, depth = (north - south) / 1000;
  const grid = atlas.dem;
  const bytes = Uint8Array.from(atob(grid.heights), char => char.charCodeAt(0));
  const elevation = new Int16Array(bytes.buffer);
  const T = THREE;
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0xa8c9c5, .012);
  let REAL = null, INUN = null;
  const lienzo3D=document.createElement('canvas');
  const gl2=(()=>{ try { return lienzo3D.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:false,powerPreference:'high-performance'}); } catch { return null; } })();
  const renderer = gl2 ? new T.WebGLRenderer({ canvas:lienzo3D, context:gl2, antialias: true, alpha: false }) : new T.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
  renderer.setClearColor(0xa8c9c5);
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = T.SRGBColorSpace;
  const camera = new T.PerspectiveCamera(41, 1, .025, 900);
  camera.position.set(...cfg.camara);
  renderer.domElement.tabIndex = 0;
  $('map').append(renderer.domElement);
  const controls = new T.OrbitControls(camera, renderer.domElement);
  controls.target.set(...cfg.mira);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * .475;
  controls.minDistance = .045;
  controls.maxDistance = cfg.lejos;
  controls.screenSpacePanning = false;
  controls.update();

  function shoreDistanceTexture() {
    const { width: columns, height: rows } = grid;
    const distance = Float32Array.from(elevation, height => height === -32768 || height === -1 ? 32 : 0);
    const diagonal = Math.SQRT2;
    // Two passes approximate distance to the visible terrain boundary in grid cells.
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const i = row * columns + col;
        let d = distance[i];
        if (col > 0) d = Math.min(d, distance[i-1] + 1);
        if (row > 0) {
          d = Math.min(d, distance[i-columns] + 1);
          if (col > 0) d = Math.min(d, distance[i-columns-1] + diagonal);
          if (col+1 < columns) d = Math.min(d, distance[i-columns+1] + diagonal);
        }
        distance[i] = d;
      }
    }
    for (let row = rows-1; row >= 0; row--) {
      for (let col = columns-1; col >= 0; col--) {
        const i = row * columns + col;
        let d = distance[i];
        if (col+1 < columns) d = Math.min(d, distance[i+1] + 1);
        if (row+1 < rows) {
          d = Math.min(d, distance[i+columns] + 1);
          if (col > 0) d = Math.min(d, distance[i+columns-1] + diagonal);
          if (col+1 < columns) d = Math.min(d, distance[i+columns+1] + diagonal);
        }
        distance[i] = d;
      }
    }
    const rgba = new Uint8Array(distance.length * 4);
    distance.forEach((d,i) => { rgba[i*4] = Math.round(Math.min(15,d) * 17); });
    const texture = new T.DataTexture(rgba, columns, rows, T.RGBAFormat);
    texture.minFilter = texture.magFilter = T.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }

  // Disco de mar centrado en la cámara: anillos cada vez más anchos (km). Sustituye al plano único de 1400 km, cuya posición
  // interpolada perdía precisión y hacía temblar el oleaje al mover la vista.
  function discoMar() {
    const caras = 72, radios = [], puntos = [0, 0, 0], ind = [];
    for (let r = .0006; r < 700; r *= 1.34) radios.push(r);
    radios.push(720);
    radios.forEach((r, i) => {
      for (let k = 0; k < caras; k++) {
        const a = k / caras * Math.PI * 2, n = (k + 1) % caras, b = 1 + i * caras;
        puntos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
        if (!i) ind.push(0, b + n, b + k);
        else ind.push(b - caras + k, b - caras + n, b + k, b + k, b - caras + n, b + n);
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(puntos, 3));
    g.setIndex(ind);
    return g;
  }

  const sea = new T.Mesh(discoMar(), new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {
      clock: { value: 0 },
      hazeRate: { value: .000144 },
      shore: { value: shoreDistanceTexture() },
      mapSpan: { value: new T.Vector2(width,depth) },
      gridSize: { value: new T.Vector2(grid.width,grid.height) }
    },
    vertexShader: 'varying vec3 cerca; void main(){cerca=vec3(position.x,modelMatrix[3].y-cameraPosition.y,position.z); gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*cerca,1.);}',
    fragmentShader: [
      'varying vec3 cerca; uniform float clock,hazeRate; uniform sampler2D shore; uniform vec2 mapSpan,gridSize;',
      'void main(){',
      'vec2 p=cerca.xz+cameraPosition.xz;',
      'vec3 ray=cerca; float dist=length(ray);',
      'vec2 w1=vec2(5.7,8.6),w2=vec2(-12.3,4.8),w3=vec2(24.,-19.);',
      'float a=dot(p,w1)-clock*1.15,b=dot(p,w2)-clock*1.52,c=dot(p,w3)-clock*2.1;',
      'float swell=sin(a)+.52*sin(b)+.16*sin(c);',
      'float detail=1.-smoothstep(3.,22.,dist);',
      'vec2 k1=vec2(49.,32.),k2=vec2(-27.,63.);',
      'float r1=dot(p,k1)-clock*2.6,r2=dot(p,k2)-clock*1.9;',
      'float chop=sin(r1)*sin(r2);',
      'vec2 slope=.009*w1*cos(a)+.0045*w2*cos(b)+.0014*w3*cos(c);',
      'slope+=.00075*detail*(k1*cos(r1)*sin(r2)+k2*sin(r1)*cos(r2));',
      'vec3 normal=normalize(vec3(-slope.x,1.,-slope.y));',
      'vec3 view=normalize(-ray);',
      'vec3 sun=normalize(vec3(-.60,.46,.65));',
      'float fresnel=pow(1.-clamp(dot(normal,view),0.,1.),4.);',
      'float glint=max(0.,dot(normal,normalize(view+sun)));',
      'vec3 water=vec3(.056,.247,.324)+swell*.019+chop*.009*detail;',
      'water=mix(water,vec3(.54,.69,.72),.51*fresnel);',
      'water+=vec3(.96,.87,.72)*(.12*pow(glint,32.)+.22*pow(glint,105.))*max(0.,dot(normal,sun));',
      'vec2 uv=p/mapSpan+.5;',
      'if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.)))){',
      'float d=texture2D(shore,(uv*(gridSize-1.)+.5)/gridSize).r*15.;',
      'float shallow=1.-smoothstep(.55,10.,d);',
      'vec3 green=vec3(.115,.405,.407)+.032*swell;',
      'water=mix(water,green,shallow*.59*(1.-fresnel*.58));',
      'float group=sin(p.x*4.2+p.y*3.6-clock*.38);',
      'float bend=.55*sin(p.x*7.1-p.y*4.6)+.22*sin(p.x*23.+p.y*19.);',
      'float phase=d*2.09+clock*1.43+bend+.24*group;',
      'float crest=smoothstep(.71,.98,cos(phase));',
      'float trailing=smoothstep(.30,.94,cos(phase-.74))*.31;',
      'float lace=.52+.23*sin(p.x*73.-p.y*41.+clock*.64)+.16*sin(p.x*111.+p.y*57.-clock*.47)+.10*chop;',
      'float gaps=.45+.55*smoothstep(-.65,.7,sin(p.x*17.2+p.y*11.4)+.53*group);',
      'float breaking=(crest*.78+trailing)*gaps*(1.-smoothstep(1.15,5.1,d));',
      'float wash=(.16+.37*smoothstep(-.48,.88,cos(phase-.86)))*(1.-smoothstep(.55,1.82,d));',
      'float foam=(breaking+wash)*smoothstep(.1,.69,d)*mix(.72,smoothstep(.22,.83,lace),detail*.68);',
      'water=mix(water,vec3(.80,.88,.87),clamp(foam,0.,.87));',
      '}',
      'float haze=1.-exp(-dist*dist*hazeRate);',
      'gl_FragColor=vec4(mix(water,vec3(.659,.788,.773),haze),1.);}'
    ].join('\n')
  }));
  sea.frustumCulled = false;
  sea.position.y = -.012;
  scene.add(sea);

  function rawHeight(value) {
    return value === -32768 ? -.02 : value / 10000;
  }

  // ---- relieve fino: donde hay construcciones, cada celda de 83 m del relieve se divide en 8 × 8 o 16 × 16 con el DTM de 1 m.
  // La malla, ground() y los sombreadores leen los mismos triángulos, así casas, vías y agua asientan sobre el mismo suelo.
  const FINO = (() => {
    const F = atlas.fino; if (!F) return null;
    const K = 16, L = K + 1, COL = 60, b8 = t => { const s = atob(t), o = new Uint8Array(s.length); for (let i = 0; i < o.length; i++) o[i] = s.charCodeAt(i); return o; };
    const dc = b8(F.celdas), n = dc.length / 4, dv = new DataView(dc.buffer), bv = new DataView(b8(F.bases).buffer), niv = b8(F.niveles), hb = b8(F.alturas), N = hb.length / 2;
    const cel = new Int32Array(n), idx = new Uint16Array(grid.width * grid.height), alt = new Float32Array(n * L * L), mallas = [];
    let p = 0, c = 0;
    for (let k = 0; k < n; k++) {
      c += dv.getInt32(k * 4, true); cel[k] = c; idx[c] = k + 1;
      const m = niv[k], w = m + 1, h = new Float32Array(w * w), q = K / m, o = k * L * L; let v = 0;
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++, p++) { let d = hb[p] | hb[N + p] << 8; if (d > 32767) d -= 65536; const a = i ? h[j * w + i - 1] : j ? h[(j - 1) * w] : bv.getInt32(k * 4, true); h[j * w + i] = a + d; }
      for (let i = 0; i < h.length; i++) h[i] /= 100000; // cm -> km
      for (let j = 0; j < L; j++) for (let i = 0; i < L; i++) {
        const x = i / q, y = j / q, a = Math.min(m - 1, Math.floor(x)), b = Math.min(m - 1, Math.floor(y)), u = x - a, t = y - b, h0 = h[b * w + a], h1 = h[b * w + a + 1], h2 = h[(b + 1) * w + a], h3 = h[(b + 1) * w + a + 1];
        alt[o + j * L + i] = u + t <= 1 ? h0 + (h1 - h0) * u + (h2 - h0) * t : h3 + (h2 - h3) * (1 - u) + (h1 - h3) * (1 - t);
      }
      mallas.push(h); v = 0;
    }
    // los bloques se guardan en una textura para que los sombreadores lean la misma altura
    const filas = Math.ceil(n / COL), tw = COL * L, th = filas * L, img = new Float32Array(tw * th), ind = new Uint8Array(grid.width * grid.height * 4);
    for (let k = 0; k < n; k++) for (let j = 0; j < L; j++) img.set(alt.subarray(k * L * L + j * L, k * L * L + j * L + L), (Math.floor(k / COL) * L + j) * tw + (k % COL) * L);
    for (let i = 0; i < idx.length; i++) if (idx[i]) { ind[i * 4] = idx[i] & 255; ind[i * 4 + 1] = idx[i] >> 8; ind[i * 4 + 3] = 255; }
    return { K, L, COL, n, cel, idx, alt, niv, mallas, tw, th, img, ind,
      en(b, u, v) { const x = u * K, y = v * K, i = Math.min(K - 1, Math.floor(x)), j = Math.min(K - 1, Math.floor(y)), s = x - i, t = y - j, o = (b - 1) * L * L + j * L + i, h0 = alt[o], h1 = alt[o + 1], h2 = alt[o + L], h3 = alt[o + L + 1]; return s + t <= 1 ? h0 + (h1 - h0) * s + (h2 - h0) * t : h3 + (h2 - h3) * (1 - s) + (h1 - h3) * (1 - t); } };
  })();

  function ground(x, z) {
    const gx = (T.MathUtils || T.Math).clamp((x / width + .5) * (grid.width - 1), 0, grid.width - 1);
    const gy = (T.MathUtils || T.Math).clamp((z / depth + .5) * (grid.height - 1), 0, grid.height - 1);
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const row = iy * grid.width, next = Math.min(iy + 1, grid.height - 1) * grid.width;
    const jx = Math.min(ix + 1, grid.width - 1);
    const u = gx - ix, v = gy - iy;
    if (FINO) { const b = FINO.idx[row + ix]; if (b) return FINO.en(b, u, v); }
    const a = rawHeight(elevation[row + ix]), b = rawHeight(elevation[row + jx]);
    const c = rawHeight(elevation[next + ix]), e = rawHeight(elevation[next + jx]);
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : e + (c - e) * (1 - u) + (b - e) * (1 - v);
  }

  const base = document.createElement('canvas');
  base.width = grid.width;
  base.height = grid.height;
  const baseCtx = base.getContext('2d');
  const terrainColors = baseCtx.createImageData(grid.width, grid.height);
  for (let i = 0; i < elevation.length; i++) {
    if (elevation[i] === -32768) continue;
    const alt = Math.min(1, Math.max(0, elevation[i] / 4300));
    const row = Math.floor(i / grid.width), col = i % grid.width;
    const n = elevation[Math.max(0,row-1)*grid.width+col];
    const w = elevation[row*grid.width+Math.max(0,col-1)];
    const shade = n === -32768 || w === -32768 ? 0 : Math.max(-28,Math.min(24,(n+w-2*elevation[i])/14));
    const coast = 10 * Math.max(0,1-alt*16);
    terrainColors.data.set([192-46*alt+shade+coast, 201-29*alt+shade+coast, 174-39*alt+shade+coast, 255], i * 4);
  }
  baseCtx.putImageData(terrainColors, 0, 0);

  const surface = document.createElement('canvas');
  surface.width = Math.min(4096, renderer.capabilities.maxTextureSize);
  surface.height = surface.width;
  const ctx = surface.getContext('2d');
  const texture = new T.CanvasTexture(surface);
  if ('colorSpace' in texture) texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.minFilter = T.LinearMipmapLinearFilter || T.LinearMipMapLinearFilter;
  const mesh = new (T.PlaneBufferGeometry || T.PlaneGeometry)(width, depth, grid.width - 1, grid.height - 1);
  mesh.rotateX(-Math.PI / 2);
  const vertices = mesh.attributes.position;
  for (let i = 0; i < elevation.length; i++) vertices.setY(i, rawHeight(elevation[i]));
  const landIndices = [];
  const oldIndices = mesh.index.array;
  for (let i = 0; i < oldIndices.length; i += 3) {
    const a = oldIndices[i], b = oldIndices[i + 1], c = oldIndices[i + 2];
    if (FINO) { const q = Math.floor(i / 6), f = Math.floor(q / (grid.width - 1)); if (FINO.idx[f * grid.width + q - f * (grid.width - 1)]) continue; }
    if (elevation[a] !== -32768 || elevation[b] !== -32768 || elevation[c] !== -32768) {
      landIndices.push(a, b, c);
    }
  }
  if (FINO) { // las celdas divididas se agregan a la misma malla
    const P0 = mesh.attributes.position.array, U0 = mesh.attributes.uv.array; let nv = 0; for (const m of FINO.niv) nv += (m + 1) * (m + 1);
    const P1 = new Float32Array(P0.length + nv * 3), U1 = new Float32Array(U0.length + nv * 2); P1.set(P0); U1.set(U0); let v = P0.length / 3;
    for (let k = 0; k < FINO.n; k++) { const m = FINO.niv[k], w = m + 1, h = FINO.mallas[k], f = Math.floor(FINO.cel[k] / grid.width), c = FINO.cel[k] % grid.width, v0 = v;
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++, v++) { const s = (c + i / m) / (grid.width - 1), t = (f + j / m) / (grid.height - 1); P1[v * 3] = (s - .5) * width; P1[v * 3 + 1] = h[j * w + i]; P1[v * 3 + 2] = (t - .5) * depth; U1[v * 2] = s; U1[v * 2 + 1] = 1 - t; }
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = v0 + j * w + i; landIndices.push(a, a + w, a + 1, a + w, a + w + 1, a + 1); } }
    mesh.setAttribute('position', new T.BufferAttribute(P1, 3)); mesh.setAttribute('uv', new T.BufferAttribute(U1, 2)); FINO.mallas = null;
  }
  mesh.setIndex(landIndices);
  mesh.deleteAttribute('normal');
  mesh.computeBoundingSphere();
  // La malla llega un nodo más allá de la costa; esta máscara de 30 m dibuja el litoral.
  const shoreline = new T.CanvasTexture(await loadImage(atlas.land));
  shoreline.anisotropy = texture.anisotropy;
  shoreline.minFilter = texture.minFilter;
  const terrain = new T.Mesh(mesh, new T.MeshBasicMaterial({ map: texture, alphaMap: shoreline, alphaTest: .5, side: T.DoubleSide }));
  let exaggeration = Number($('exag').value);
  terrain.scale.y = exaggeration;
  scene.add(terrain);

  function decodeBytes(text) {
    const binary = atob(text), out = new Uint8Array(binary.length);
    for (let i = 0; i < out.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('No se pudo cargar una capa cartográfica.'));
      img.src = src;
    });
  }

  await Promise.all(atlas.layers.map(async layer => {
    layer.texture = await loadImage(layer.image);
    if (layer.detail) layer.detailTexture = await loadImage(layer.detail);
    if (layer.fill) layer.fillTexture = await loadImage(layer.fill);
  }));

  const treeRows = [];
  function makeTree(node, list, parents = []) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = node.checked;
    label.append(checkbox, document.createTextNode(node.name));
    list.append(li);
    checkbox.addEventListener('change', () => { node.checked = checkbox.checked; dirty = true; });
    if (node.children) {
      const detail = document.createElement('details');
      detail.open = node.expanded || parents.length === 0;
      const summary = document.createElement('summary');
      summary.append(label);
      const children = document.createElement('ul');
      detail.append(summary, children);
      li.append(detail);
      node.children.forEach(child => makeTree(child, children, [...parents, node]));
    } else {
      const row = document.createElement('div');
      row.className = 'layer-tree-row';
      const name = document.createElement('button');
      name.className = 'layer-name';
      name.type = 'button';
      name.textContent = node.name;
      name.setAttribute('aria-haspopup','dialog');
      checkbox.setAttribute('aria-label','Mostrar ' + node.name);
      name.addEventListener('click', () => openAttributes(node.id));
      row.append(checkbox,name);
      li.append(row);
      treeRows[node.id] = { node, label: row, parents };
    }
  }

  const attributeDialog = $('attributeDialog');
  const attributeSearch = $('attributeSearch');
  const pageSize = 25;
  const attributeOrder = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  const attributeNumber = new Intl.NumberFormat('es', { maximumSignificantDigits: 16, useGrouping: false });
  let attributeData, attributePage = 0, sortColumn = -1, sortDirection = 1;

  function attributeText(value) {
    if (value === null) return '\u2014';
    if (typeof value === 'number') return attributeNumber.format(value);
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  function openAttributes(index) {
    const layer = atlas.layers[index];
    attributeData = layer.attributes;
    attributePage = 0;
    sortColumn = -1;
    sortDirection = 1;
    attributeSearch.value = '';
    $('attributeTitle').textContent = layer.name;
    $('attributeSource').textContent = attributeData ? 'Fuente · ' + attributeData.source : 'Tipo de capa · Ráster';
    $('attributeContent').hidden = !attributeData;
    $('attributeRaster').hidden = Boolean(attributeData);
    if (attributeData) renderAttributes();
    attributeDialog.showModal();
  }

  function renderAttributes() {
    const table = $('attributeTable');
    const query = attributeSearch.value.trim().toLocaleLowerCase('es');
    const rows = query ? attributeData.rows.filter(row => row.some(value =>
      value !== null && (attributeText(value).toLocaleLowerCase('es').includes(query) ||
      String(value).toLocaleLowerCase('es').includes(query)))) : attributeData.rows.slice();
    if (sortColumn >= 0) {
      rows.sort((a,b) => {
        const left = a[sortColumn], right = b[sortColumn];
        if (left === null || right === null) return Number(left === null) - Number(right === null);
        const difference = typeof left === 'number' && typeof right === 'number'
          ? left - right : attributeOrder.compare(attributeText(left),attributeText(right));
        return difference * sortDirection;
      });
    }
    const previousFocus = table.contains(document.activeElement) ? document.activeElement.dataset.column : undefined;
    table.replaceChildren();
    const heading = table.createTHead().insertRow();
    attributeData.columns.forEach((column,i) => {
      const th = document.createElement('th');
      th.scope = 'col';
      if (sortColumn === i) th.setAttribute('aria-sort',sortDirection === 1 ? 'ascending' : 'descending');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = column;
      button.dataset.column = i;
      button.title = 'Ordenar por ' + column;
      button.addEventListener('click', () => {
        sortDirection = sortColumn === i ? -sortDirection : 1;
        sortColumn = i;
        attributePage = 0;
        renderAttributes();
      });
      th.append(button);
      heading.append(th);
    });
    if (previousFocus !== undefined) heading.querySelector('[data-column="' + previousFocus + '"]')?.focus();
    const body = table.createTBody();
    const first = attributePage * pageSize;
    const last = Math.min(first + pageSize,rows.length);
    rows.slice(first,last).forEach(values => {
      const row = body.insertRow();
      values.forEach(value => { row.insertCell().textContent = attributeText(value); });
    });
    if (!rows.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = attributeData.columns.length;
      cell.textContent = 'No se encontraron registros.';
    }
    $('attributeCount').textContent = rows.length ? (first+1) + '\u2013' + last + ' de ' + rows.length + ' registros' : '0 registros';
    $('attributePrev').disabled = attributePage === 0;
    $('attributeNext').disabled = last >= rows.length;
  }

  attributeSearch.addEventListener('input', () => { attributePage = 0; renderAttributes(); });
  $('attributePrev').addEventListener('click', () => { attributePage--; renderAttributes(); });
  $('attributeNext').addEventListener('click', () => { attributePage++; renderAttributes(); });

  let dirty = true;
  makeTree(atlas.tree, $('tree'));
  function legendEntry(list, name, color, shape = '', weight = '') {
    const item = document.createElement('li');
    const symbol = document.createElement('span');
    symbol.className = 'legend-symbol' + (shape ? ' ' + shape : '');
    symbol.setAttribute('aria-hidden','true');
    symbol.style.setProperty('--symbol',color);
    if (weight) symbol.style.setProperty('--weight',weight);
    item.append(symbol,document.createTextNode(name));
    list.append(item);
    return item;
  }

  const thermalColors = ['#3559a5','#63a4ce','#a7d9d4','#f5e6a5','#f4ac63','#d56b4c','#9e394b'];
  const thermalGradientCSS = 'linear-gradient(90deg,'+thermalColors.join(',')+')';
  const riverSpeedColors=['#2960d6','#29cbba','#ffc34d','#f96c42'];
  document.documentElement.style.setProperty('--river-speed-gradient','linear-gradient(90deg,'+riverSpeedColors.join(',')+')');
  const simulationSymbols = [
    ['Lluvia simulada', '#c7f0ff', 'dash'],
    ['Nubes sobre la cuenca activa', 'linear-gradient(90deg,#698797,#e0ebee,#8ba4b2)'],
    ['Límite de la cuenca seleccionada', '#f1c77e', 'dash'],
    ['Escurrimiento superficial · sentido de la flecha', '#00968a', 'arrow'],
    ['Velocidad estimada de las flechas · m/s', 'var(--runoff-gradient)'],
    ['Agua fuera del cauce · de 5 cm a más de 2 m', 'linear-gradient(90deg,#96def7,#3a9ce8,#2468d0,#3038a4,#541e78)'],
    ['Charcas en hondonadas', '#40d6bc'],
    ['Velocidad estimada en los ríos · 0 a \u2265 4 m/s', 'var(--river-speed-gradient)'],
    ['Cauce de orden 1 · cabecera', '#83e8dd', 'line', '2px'],
    ['Cauce de orden 2', '#45bbf0', 'line', '3px'],
    ['Cauce de orden 3', '#177ae7', 'line', '4px'],
    ['Cauce de orden 4', '#1f4fc4', 'line', '5px'],
    ['Marcador móvil del recorrido del agua', '#e7ffff', 'dot'],
    ['Conexión aproximada del cauce con el mar', '#b0f7ff', 'dash'],
    ['Ondas en el punto de descarga', '#83e8ed', 'outline'],
    ['Isoyetas · precipitación acumulada por periodo', 'linear-gradient(90deg,#e4eff3,#99cfe0,#4296c1,#225796,#1e255b)'],
    ['Isotermas · temperatura del aire a 2 m (°C)', thermalGradientCSS],
    ['Mar, oleaje y espuma litoral', '#327980', 'foam'],
    ['Terreno 3D', 'linear-gradient(90deg,#c0c9ae,#929e87)'],
    ['Nubes GOES-19 · infrarrojo', 'linear-gradient(90deg,#ffffff22,#ffffff)'],
    ['Lluvia IMERG · 0,1 a \u2265 45 mm/h', 'linear-gradient(90deg,#46aa78,#f0e15a,#f5963c,#e14646,#a0328c)'],
    ['Cruce de vía seco o con poca agua', '#7fd4ea', 'dot'],
    ['Cruce que no se debe pasar o con desborde', '#ff5f6d', 'dot']
  ];
  const simulationRows = simulationSymbols.map(entry => legendEntry($('simulationLegend'),...entry));

  const mapSymbols = {
    0: ['triangle','triangle','triangle','triangle'],
    1: ['line','line','line','line'],
    2: ['line'],
    3: ['dash','outline'],
    5: ['line','line']
  };
  const symbolWeights = { 0:['8px','10px','12px','14px'], 1:['1px','2px','4px','6px'], 5:['1px','3px'] };
  const uncategorized = {
    4: [['Límite de microcuenca', '#ff8401', 'dash']],
    7: [['Sombreado del relieve', 'linear-gradient(90deg,#6c726a,#d1d6c8)']]
  };
  const cartographyLegendGroups = atlas.layers.map((layer,i) => {
    const group = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = layer.name;
    const list = document.createElement('ul');
    list.className = 'legend-list';
    const entries = layer.legend?.length ? layer.legend.map(([name,color],j) => [
      name, color,
      mapSymbols[i]?.[j] || mapSymbols[i]?.[0], symbolWeights[i]?.[j]
    ]) : uncategorized[i];
    entries.forEach(entry => legendEntry(list,...entry));
    group.append(heading,list);
    $('cartographyLegend').append(group);
    return group;
  });
  const labelLegendRows = [
    ['Número o nombre de cuenca', '#193f3c', 'outline'],
    ['Identificador de predio', '#f5f0d8'],
    ['Índice de cruce vial', '#edbb82', 'outline'],
    ['Nombre o tipo de vía', '#c9a66b', 'line'],
    ['Cota de curva de nivel', '#be7d46', 'line'],
    ['Norte de referencia', '#ead2a1', 'triangle']
  ].map(entry => legendEntry($('labelsLegend'),...entry));

  function layerVisible(layer, row, scale) {
    return row.node.checked && row.parents.every(parent => parent.checked) &&
      (!layer.min || scale <= layer.min) && (!layer.max || scale >= layer.max);
  }

  function drawMapImage(image, [x0,y0,x1,y1]) {
    ctx.drawImage(image,
      (x0 - west) / (east - west) * surface.width,
      (north - y1) / (north - south) * surface.height,
      (x1 - x0) / (east - west) * surface.width,
      (y1 - y0) / (north - south) * surface.height);
  }

  const elevationContourLayer = 5;
  function compose(scale, visible, overviewWeather) {
    ctx.clearRect(0, 0, surface.width, surface.height);
    const real = REAL?.activo;
    if (!real) ctx.drawImage(base, 0, 0, surface.width, surface.height);
    for (let i = atlas.layers.length - 1; i >= 0; i--) {
      if (i === elevationContourLayer && overviewWeather) {
        ctx.globalCompositeOperation = 'source-over';
        if (real) ctx.globalAlpha = .62;
        drawMapImage(overviewWeather.material.map.image,overviewWeather.userData.mapRect);
        ctx.globalAlpha = 1;
      }
      if (!visible[i] || (i === 2 && REAL?.viasReales())) continue;
      if (real) ctx.globalAlpha = [1,.42,1,.5,.6,.55,Math.min(1,REAL.opciones.predios*1.6),1][i];
      const layer = atlas.layers[i];
      if (i < detailLayers.length && scale <= detailScale && streams.get(i)?.ready !== false) {
        if (layer.fillTexture) { ctx.globalCompositeOperation = real ? 'source-over' : layer.blend; drawMapImage(layer.fillTexture,layer.rect); }
        ctx.globalAlpha = 1;
        continue;
      }
      const image = layer.detailTexture && scale <= 13000 ? layer.detailTexture : layer.texture;
      ctx.globalCompositeOperation = real ? 'source-over' : layer.blend;
      drawMapImage(image,layer.rect);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';
    texture.needsUpdate = true;
  }


  const detailScale = 30000;
  const cartography = new T.Group();
  const detailLayers = atlas.geometry.map(() => new T.Group());
  const detailObjects = [];
  const widthUniform = { value: 1 };
  detailLayers.forEach(group => cartography.add(group));
  cartography.scale.y = exaggeration;
  scene.add(cartography);

  function unpackColor(value) {
    const components = value.split(',').slice(0, 4).map(Number);
    return { color: new T.Color('rgb(' + components.slice(0, 3).join(',') + ')'), alpha: components[3] / 255 };
  }

  function sampledPath(coords) {
    const points = [];
    for (let i = 0; i < coords.length; i += 2) {
      const x = coords[i] / 1000, z = coords[i + 1] / 1000;
      if (points.length) {
        const prev = points[points.length - 1];
        const steps = Math.ceil(Math.hypot(x - prev[0], z - prev[1]) / .022);
        if (!steps) continue;
        for (let n = 1; n < steps; n++) {
          points.push([prev[0] + (x - prev[0]) * n / steps, prev[1] + (z - prev[1]) * n / steps]);
        }
      }
      points.push([x, z]);
    }
    return points;
  }

  function detailMaterial(color, opacity, dash, gap) {
    return new T.ShaderMaterial({
      transparent: opacity < .995,
      depthWrite: opacity >= .995,
      side: T.DoubleSide,
      fog: true,
      uniforms: Object.assign(T.UniformsUtils.clone(T.UniformsLib.fog), {
        tint: { value: color }, opacity: { value: opacity }, dash: { value: dash }, gap: { value: gap },
        widthFactor: widthUniform
      }),
      vertexShader: [
        '#include <fog_pars_vertex>',
        'attribute vec2 lateral; attribute float along; attribute float tone;',
        'uniform float widthFactor; varying float vAlong; varying float vTone;',
        'void main() {',
        '  vec3 p = position; p.xz += lateral * widthFactor;',
        '  vAlong = along; vTone = tone;',
        '  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);',
        '  gl_Position = projectionMatrix * mvPosition;',
        '  #include <fog_vertex>',
        '}'
      ].join('\n'),
      fragmentShader: [
        '#include <fog_pars_fragment>',
        'uniform vec3 tint; uniform float opacity, dash, gap, widthFactor;',
        'varying float vAlong; varying float vTone;',
        'void main() {',
        '  if (gap > 0.0 && mod(vAlong, (dash + gap) * widthFactor) > dash * widthFactor) discard;',
        '  gl_FragColor = vec4(tint * vTone, opacity);',
        '  #include <fog_fragment>',
        '}'
      ].join('\n')
    });
  }

  function makeRibbons(paths, style, settings) {
    const ink = unpackColor(style.line_color);
    if (style.line_style === 'no' || ink.alpha <= 0 || !paths.length) return null;
    const half = Math.max(.17, Number(style.line_width || .2) * 5.5) / 1000;
    const patterns = { dash: [4, 2], dot: [1, 2], dash_dot: [4, 2] };
    const pattern = style.use_custom_dash === '1'
      ? style.customdash.split(';').map(value => Number(value) * .007)
      : (patterns[style.line_style] || [0, 0]).map(value => value * half * 2);
    const pos = [], lateral = [], along = [], tone = [], faces = [];
    function vertex(x, y, z, nx, nz, d, shade) {
      pos.push(x, y, z);
      lateral.push(nx, nz);
      along.push(d);
      tone.push(shade);
    }
    const thickness = settings.thickness;
    const stride = thickness ? 4 : 2;
    for (const path of paths) {
      const pts = sampledPath(path);
      if (pts.length < 2) continue;
      let distance = 0;
      const start = pos.length / 3;
      const closed = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
      for (let i = 0; i < pts.length; i++) {
        const [x, z] = pts[i];
        const prev = pts[i - 1] || (closed ? pts[pts.length - 2] : pts[i]);
        const next = pts[i + 1] || (closed ? pts[1] : pts[i]);
        const before = Math.hypot(x - prev[0], z - prev[1]);
        const after = Math.hypot(next[0] - x, next[1] - z);
        const ax = before ? (z - prev[1]) / before : (next[1] - z) / after;
        const az = before ? (prev[0] - x) / before : (x - next[0]) / after;
        const bx = after ? (next[1] - z) / after : ax;
        const bz = after ? (x - next[0]) / after : az;
        const normal = Math.hypot(ax + bx, az + bz);
        const join = normal ? Math.min(2, 2 / normal) : 1;
        const nx = (normal ? (ax + bx) / normal : ax) * half * join;
        const nz = (normal ? (az + bz) / normal : az) * half * join;
        if (i) distance += before;
        const height = ground(x, z) + settings.rise;
        vertex(x, height, z, nx, nz, distance, 1);
        vertex(x, height, z, -nx, -nz, distance, 1);
        if (thickness) {
          vertex(x, height - thickness, z, nx, nz, distance, .64);
          vertex(x, height - thickness, z, -nx, -nz, distance, .64);
        }
        if (!i) continue;
        const a = start + (i - 1) * stride, b = a + stride;
        faces.push(a, b, a + 1, a + 1, b, b + 1);
        if (thickness) faces.push(a, a + 2, b, b, a + 2, b + 2,
          a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
      }
    }
    if (!faces.length) return null;
    const geom = new T.BufferGeometry();
    geom.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geom.setAttribute('lateral', new T.Float32BufferAttribute(lateral, 2));
    geom.setAttribute('along', new T.Float32BufferAttribute(along, 1));
    geom.setAttribute('tone', new T.Float32BufferAttribute(tone, 1));
    geom.setIndex(faces);
    return new T.Mesh(geom, detailMaterial(ink.color, settings.opacity * ink.alpha, pattern[0] || 0, pattern[1] || 0));
  }

  function shapeFill(shapes, style, rise, thickness, opacity) {
    const ink = unpackColor(style.color);
    if (ink.alpha <= 0 || style.style === 'no') return [];
    const top = [], walls = [];
    function point(x, z, lift) { return [x, ground(x, z) + lift, z]; }
    function face(ax, az, bx, bz, cx, cz, budget) {
      const ab = Math.hypot(ax - bx, az - bz), bc = Math.hypot(bx - cx, bz - cz), ca = Math.hypot(cx - ax, cz - az);
      if (budget && Math.max(ab, bc, ca) > .045) {
        if (ab >= bc && ab >= ca) {
          const x = (ax + bx) / 2, z = (az + bz) / 2;
          face(ax, az, x, z, cx, cz, budget - 1);
          face(x, z, bx, bz, cx, cz, budget - 1);
        } else if (bc >= ca) {
          const x = (bx + cx) / 2, z = (bz + cz) / 2;
          face(ax, az, bx, bz, x, z, budget - 1);
          face(ax, az, x, z, cx, cz, budget - 1);
        } else {
          const x = (cx + ax) / 2, z = (cz + az) / 2;
          face(ax, az, bx, bz, x, z, budget - 1);
          face(x, z, bx, bz, cx, cz, budget - 1);
        }
      } else {
        top.push(...point(ax, az, rise), ...point(bx, bz, rise), ...point(cx, cz, rise));
      }
    }
    for (const [rings, triangles] of shapes) {
      for (let j = 0; j + 5 < triangles.length; j += 6) {
        face(triangles[j] / 1000, triangles[j + 1] / 1000, triangles[j + 2] / 1000,
          triangles[j + 3] / 1000, triangles[j + 4] / 1000, triangles[j + 5] / 1000, 8);
      }
      if (!thickness) continue;
      for (const ring of rings) {
        const pts = sampledPath(ring);
        for (let j = 1; j < pts.length; j++) {
          const a = pts[j - 1], b = pts[j];
          const p = point(...a, rise), q = point(...b, rise);
          const r = point(...a, rise - thickness), s = point(...b, rise - thickness);
          walls.push(...p, ...r, ...q, ...q, ...r, ...s);
        }
      }
    }
    function meshFrom(data, color, alpha) {
      const geom = new T.BufferGeometry();
      geom.setAttribute('position', new T.Float32BufferAttribute(data, 3));
      return new T.Mesh(geom, new T.MeshBasicMaterial({
        color, opacity: alpha, transparent: alpha < .995, depthWrite: alpha >= .995, side: T.DoubleSide
      }));
    }
    const result = top.length ? [meshFrom(top, ink.color, ink.alpha * opacity)] : [];
    if (walls.length) result.push(meshFrom(walls, ink.color.clone().multiplyScalar(.62), Math.min(1, ink.alpha * opacity + .22)));
    return result;
  }

  const markers = [];
  function markerObjects(shapes, parts, opacity, group) {
    parts.forEach((style, slot) => {
      const ink = unpackColor(style.color);
      if (!ink.alpha) return;
      const isTriangle = style.name === 'triangle';
      const radius = (Number(style.size) || 4) * .0056;
      const thickness = slot === 0 ? .0024 : .009;
      const sides = isTriangle ? 3 : 20;
      const Cylinder = T.CylinderBufferGeometry || T.CylinderGeometry;
      const outline = unpackColor(style.outline_color || '255,255,255,255');
      const geom = new Cylinder(radius * (isTriangle ? .84 : 1), radius, thickness, sides);
      const material = new T.MeshBasicMaterial({ color: ink.color, opacity: ink.alpha * opacity, transparent: ink.alpha * opacity < .995 });
      const side = new T.MeshBasicMaterial({ color: ink.color.clone().multiplyScalar(.64), transparent: ink.alpha < .995, opacity: ink.alpha * opacity });
      for (const [x, z] of shapes) {
        const object = new T.Group();
        const marker = new T.Mesh(geom, [side, material, side]);
        marker.rotation.y = Number(style.angle || 0) * Math.PI / 180;
        marker.position.y = thickness / 2;
        object.add(marker);
        if (isTriangle && style.outline_style !== 'no') {
          const ring = new T.Mesh(new Cylinder(radius * 1.11, radius * 1.11, .001, 3),
            new T.MeshBasicMaterial({ color: outline.color, opacity: outline.alpha * opacity, transparent: outline.alpha < .995 }));
          ring.rotation.y = marker.rotation.y;
          object.add(ring);
        }
        const px = x / 1000, pz = z / 1000;
        object.position.set(px, ground(px, pz) + (slot ? .008 : .005), pz);
        group.add(object);
        markers.push(object);
      }
    });
  }

  function addShapes(i, style, owner, shapes, paths) {
      const opacity = style.opacity * atlas.layers[i].op;
      style.parts.forEach((part, slot) => {
        const rise = [.0, .0034, .006, .0038, .005, .0024, .010][i] + slot * .00085;
        if (part.type === 'SimpleFill') {
          for (const fill of shapeFill(shapes, part, rise, i === 6 ? .007 : 0, opacity)) {
            fill.renderOrder = 1;
            if (i === 6) {
              fill.material.transparent = true;
              fill.material.depthWrite = false;
            }
            owner.add(fill);
          }
        }
        const line = part.type === 'SimpleFill'
          ? { line_color: part.outline_color, line_width: part.outline_width, line_style: part.outline_style }
          : part;
        const ribbon = makeRibbons(paths, line, {
          rise: rise + (part.type === 'SimpleFill' ? .0007 : 0),
          thickness: i === 2 && !slot ? .003 : i === 1 ? .0013 : 0, opacity
        });
        if (ribbon) {
          // Render rivers and roads above parcel fills and outlines, with terrain depth testing.
          ribbon.renderOrder = i === 2 ? 5 + slot * .1 : i === 1 ? 4 : i === 6 ? 3 : 2;
          if (i === 1 || i === 2 || i === 6) {
            ribbon.material.transparent = true;
            ribbon.material.depthWrite = false;
          }
          owner.add(ribbon);
          REAL?.adopta(i,ribbon);
        }
      });
  }

  // Las capas con muchas líneas (Isabela) se generan por teselas alrededor de la vista.
  const streams = new Map();
  atlas.geometry.forEach(({ groups, tiles }, i) => {
    const owners = groups.map(bucket => {
      const owner = new T.Group();
      detailLayers[i].add(owner);
      detailObjects.push({ owner, threshold: bucket.close });
      const { shapes, style } = bucket;
      if (i === 0) markerObjects(shapes, style.parts, style.opacity * atlas.layers[i].op, owner);
      else if (!tiles) addShapes(i, style, owner, shapes, i === 6 ? shapes.flatMap(shape => shape[0]) : shapes);
      return owner;
    });
    if (!tiles) return;
    const list = new Map();
    for (const [id, group, start, length] of tiles.index) {
      if (!list.has(id)) list.set(id, {
        x: (id % tiles.columns + .5) * tiles.size - width / 2, z: (Math.floor(id / tiles.columns) + .5) * tiles.size - depth / 2,
        parts: [], built: null
      });
      list.get(id).parts.push([group, start, length]);
    }
    streams.set(i, { i, groups, owners, tiles: [...list.values()], half: tiles.size / 2, unit: tiles.unit * 1000,
      data: new Int16Array(decodeBytes(tiles.data).buffer), ready: false });
  });

  function buildTile(stream, tile) {
    const { data, unit, groups, owners, i } = stream;
    tile.built = [];
    for (const [group, start, length] of tile.parts) {
      const paths = [], end = start + length;
      let k = start;
      while (k < end) {
        const n = data[k++], path = new Array(n * 2);
        let x = 0, z = 0;
        for (let j = 0; j < n; j++) {
          x += data[k++]; z += data[k++];
          path[j * 2] = tile.x * 1000 + x * unit; path[j * 2 + 1] = tile.z * 1000 + z * unit;
        }
        paths.push(path);
      }
      const holder = new T.Group();
      addShapes(i, groups[group].style, holder, [], paths);
      owners[group].add(holder);
      tile.built.push([owners[group], holder]);
    }
  }

  function dropTile(tile) {
    for (const [owner, holder] of tile.built) {
      owner.remove(holder);
      holder.children.forEach(mesh => { REAL?.suelta(mesh); mesh.geometry.dispose(); if (!mesh.userData.cauce) mesh.material.dispose(); });
    }
    tile.built = null;
  }

  function streamDetail(scale, visible) {
    if (scale > detailScale * 1.6) {
      for (const stream of streams.values()) stream.ready = false;
      return;
    }
    const view = camera.position.distanceTo(controls.target), { x, z } = controls.target, pending = [];
    for (const stream of streams.values()) {
      if (!visible[stream.i]) { stream.ready = false; continue; }
      const reach = stream.i === 4 || stream.i === 5 ? Math.min(15, Math.max(3.5, view * 1.5 + 1.5)) : Math.min(45, Math.max(9, view * 3 + 6));
      let missing = 0;
      for (const tile of stream.tiles) {
        const away = Math.hypot(Math.max(0, Math.abs(tile.x - x) - stream.half), Math.max(0, Math.abs(tile.z - z) - stream.half));
        if (tile.built) { if (away > reach * 1.5 + 6) dropTile(tile); }
        else if (away <= reach) { missing++; pending.push([away, stream, tile]); }
      }
      if (!missing) stream.ready = true;
    }
    pending.sort((a, b) => a[0] - b[0]);
    const started = performance.now();
    for (const [, stream, tile] of pending) {
      buildTile(stream, tile);
      if (performance.now() - started > 14) break;
    }
  }

  function updateDetail(scale, visible) {
    streamDetail(scale, visible);
    const active = scale <= detailScale;
    cartography.visible = active;
    if (!active) return;
    const w = T.Math.clamp(scale / 12000, .13, 2.4);
    widthUniform.value = w;
    for (let i = 0; i < detailLayers.length; i++) detailLayers[i].visible = visible[i] && !(i === 2 && REAL?.viasReales());
    for (const item of detailObjects) item.owner.visible = !item.threshold || scale <= item.threshold;
    for (const marker of markers) {
      const s = T.Math.clamp(w, .24, 1.65);
      marker.scale.set(s, Math.min(1, Math.sqrt(s)), s);
    }
  }



  // [x, y, número, giro] en Float32; el resto de cada etiqueta es común a la capa.
  for (const layer of atlas.layers) {
    for (const limit of Object.keys(layer.labels)) {
      const { packed, style } = layer.labels[limit];
      if (!packed) continue;
      const raw = new Float32Array(decodeBytes(packed).buffer), rows = [];
      for (let i = 0; i < raw.length; i += 4) rows.push([midX + raw[i], midY - raw[i + 1], String(raw[i + 2]), ...style, raw[i + 3]]);
      layer.labels[limit] = rows;
    }
  }
  const labelStyles = [
    { i: 0, name: 'Cruces críticos', kind: 'crossing', limit: 12, repeat: 120, lift: .028, offset: -16 },
    { i: 6, name: 'Predios rurales', kind: 'parcel', limit: 11, repeat: 82, lift: .013, offset: 0 },
    { i: 3, name: 'Áreas de cuenca', kind: 'basin', limit: 15, repeat: 0, lift: .006, offset: 0 },
    { i: 2, name: 'Tipos de vía', kind: 'road', limit: 9, repeat: 150, lift: .009, offset: -9 },
    { i: 5, name: 'Cotas de curvas de nivel', kind: 'contour', limit: 11, repeat: 130, lift: .005, offset: 0 }
  ];
  const labelsEnabled = new Map();
  $('labelSwitch').addEventListener('change', () => {
    $('labelOptions').disabled = !$('labelSwitch').checked;
  });
  for (const style of labelStyles) {
    const row = document.createElement('label');
    row.className = 'label-option';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = style.kind !== 'road';
    const swatch = document.createElement('i');
    swatch.className = 'label-swatch ' + style.kind;
    row.append(box, swatch, document.createTextNode(style.name));
    $('labelLayers').append(row);
    labelsEnabled.set(style.i, box);
  }

  const labelPool = [];
  const previouslyPlaced = new Set();
  const measurements = new Map();
  const labelMetrics = document.createElement('canvas').getContext('2d');
  const labelPoint = new T.Vector3(), forwardPoint = new T.Vector3();
  const labelDensity = { sparse: .58, balanced: 1, full: 1.52 };
  const CSS_FONT = 'system-ui, Segoe UI, sans-serif';

  function labelWidth(style, text) {
    const key = style.kind + '|' + text;
    if (!measurements.has(key)) {
      const size = { crossing: 11, parcel: 11, basin: 12, road: 11, contour: 10 }[style.kind];
      labelMetrics.font = '650 ' + size + 'px ' + CSS_FONT;
      measurements.set(key, labelMetrics.measureText(text).width + (/crossing|basin|parcel/.test(style.kind) ? 14 : 4));
    }
    return measurements.get(key);
  }

  function terrainBlocks(px, height, pz) {
    const distance = Math.hypot(camera.position.x - px, camera.position.z - pz);
    const near = Math.min(.12, .042 / Math.max(distance, .042));
    for (const t of [near, near * 2, .19, .31, .46, .63, .8]) {
      const x = px + (camera.position.x - px) * t;
      const z = pz + (camera.position.z - pz) * t;
      if (ground(x, z) * exaggeration > height + (camera.position.y - height) * t + .006) return true;
    }
    return false;
  }

  function overlap(a, b, gap) {
    return a.left < b.right + gap && a.right > b.left - gap &&
      a.top < b.bottom + gap && a.bottom > b.top - gap;
  }


  const groundLabels = [];
  const groundLabelTextures = new Map();
  const groundLabelLayer = new T.Group();
  scene.add(groundLabelLayer);

  function groundLabelTexture(item) {
    const key = item.kind + ':' + item.text;
    if (!groundLabelTextures.has(key)) {
      const canvas = document.createElement('canvas');
      const parcel = item.kind === 'parcel';
      const font = (parcel ? '700 11px ' : '650 10px ') + CSS_FONT;
      const ctx = canvas.getContext('2d');
      ctx.font = font;
      const w = Math.ceil(ctx.measureText(item.text).width + (parcel ? 14 : 7)), h = 18;
      canvas.width = 2 ** Math.ceil(Math.log2(w * 3));
      canvas.height = 64;
      ctx.scale(canvas.width / w, canvas.height / h);
      if (parcel) {
        ctx.beginPath();
        ctx.roundRect(.75, .75, w - 1.5, h - 1.5, 4);
        ctx.fillStyle = '#f5f0d8';
        ctx.fill();
        ctx.strokeStyle = '#686b4b';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (!parcel) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.8;
        ctx.lineJoin = 'round';
        ctx.strokeText(item.text, w / 2, h / 2);
      }
      ctx.fillStyle = parcel ? '#292e20' : '#553a2b';
      ctx.fillText(item.text, w / 2, h / 2);
      const texture = new T.CanvasTexture(canvas);
      texture.minFilter = T.LinearMipmapLinearFilter || T.LinearMipMapLinearFilter;
      texture.magFilter = T.LinearFilter;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      groundLabelTextures.set(key, texture);
    }
    return groundLabelTextures.get(key);
  }

  const anchorView = new T.Vector3();
  function groundLayout(item, style, width, viewportW, viewportH) {
    const { px, pz } = item;
    const lift = (style.i === 6 ? .0118 : .0029) * exaggeration + .00015;
    function altitude(x, z) { return ground(x, z) * exaggeration + lift; }
    const right = camera.matrixWorld.elements;
    let rx = Math.cos(item.rotation), rz = -Math.sin(item.rotation);
    if (style.i === 6) {
      const d = Math.hypot(right[0], right[2]) || 1;
      rx = right[0] / d;
      rz = right[2] / d;
    } else {
      const x = px + rx * .02, z = pz + rz * .02;
      forwardPoint.set(x, altitude(x, z), z).project(camera);
      if (forwardPoint.x < item.nx) { rx *= -1; rz *= -1; }
    }
    const y = altitude(px, pz);
    anchorView.set(px, y, pz).applyMatrix4(camera.matrixWorldInverse);
    const pixel = -anchorView.z * 2 * Math.tan(camera.fov * Math.PI / 360) / viewportH;
    const toCamera = Math.hypot(camera.position.x - px, camera.position.z - pz, camera.position.y - y);
    const incidence = Math.max(.2, (camera.position.y - y) / toCamera);
    const sizeFactor = 1;
    const halfWidth = width * pixel * .59 * sizeFactor;
    const halfHeight = 9 * pixel * sizeFactor / Math.pow(incidence, .85);
    const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    const positions = [];
    for (let row = 0; row <= 3; row++) {
      const v = (1 - 2 * row / 3) * halfHeight;
      for (let col = 0; col <= 6; col++) {
        const u = (2 * col / 6 - 1) * halfWidth;
        const x = px + rx * u + rz * v, z = pz + rz * u - rx * v;
        const h = altitude(x, z);
        positions.push(x, h, z);
        forwardPoint.set(x, h, z).project(camera);
        const sx = (forwardPoint.x + 1) * viewportW / 2, sy = (1 - forwardPoint.y) * viewportH / 2;
        bounds.left = Math.min(bounds.left, sx);
        bounds.right = Math.max(bounds.right, sx);
        bounds.top = Math.min(bounds.top, sy);
        bounds.bottom = Math.max(bounds.bottom, sy);
      }
    }
    return { bounds, positions };
  }

  function placeGroundLabel(item, index) {
    let mesh = groundLabels[index];
    if (!mesh) {
      const Plane = T.PlaneBufferGeometry || T.PlaneGeometry;
      const geometry = new Plane(1, 1, 6, 3);
      const material = new T.MeshBasicMaterial({
        transparent: true, alphaTest: .06, depthWrite: false, side: T.DoubleSide, fog: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
      });
      mesh = new T.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      groundLabelLayer.add(mesh);
      groundLabels.push(mesh);
    }
    const map = groundLabelTexture(item);
    if (mesh.material.map !== map) {
      mesh.material.map = map;
      mesh.material.needsUpdate = true;
    }
    mesh.geometry.attributes.position.array.set(item.surface.positions);
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.visible = true;
  }


  const visibleLabelKinds = new Set();
  function refreshLabels(scale, visible) {
    const viewportW = innerWidth, viewportH = innerHeight;
    const density = labelDensity[$('labelDensity').value];
    const screen = Math.min(1.3, Math.max(.47, Math.sqrt(viewportW * viewportH / 1050000)));
    const gap = Math.max(5, Math.round(10 / density));
    const total = Math.round(42 * density * screen);
    const ui = [$('mast'), $('tools'), $('timelineBar'), $('nav'), $('modos'), $('weatherIcons')].map(el => el.getBoundingClientRect());
    const occupied = [], accepted = [];
    if ($('labelSwitch').checked) {
      for (const style of labelStyles) {
        const index = style.i;
        if (!visible[index] || !labelsEnabled.get(index).checked || (index === 3 && scale <= 35000)) continue;
        const rules = atlas.layers[index].labels;
        const limit = Object.keys(rules).find(key => scale <= Number(key));
        if (!limit) continue;
        const options = [];
        const labelReach = camera.position.distanceTo(controls.target) * 4 + 1;
        for (const [x, y, txt, , , , , color, , , rotation] of rules[limit]) {
          const px = (x - midX) / 1000, pz = (midY - y) / 1000;
          if (Math.abs(px - controls.target.x) > labelReach || Math.abs(pz - controls.target.z) > labelReach) continue;
          const height = ground(px, pz) * exaggeration + style.lift;
          labelPoint.set(px, height, pz).project(camera);
          if (labelPoint.z < -1 || labelPoint.z > 1 || Math.abs(labelPoint.x) > 1 || Math.abs(labelPoint.y) > 1) continue;
          const sx = (labelPoint.x + 1) * viewportW / 2;
          const sy = (1 - labelPoint.y) * viewportH / 2 + style.offset;
          const key = index + ':' + txt + ':' + x + ':' + y;
          const score = Math.hypot(sx - viewportW * .5, sy - viewportH * .51) - (previouslyPlaced.has(key) ? 28 : 0);
          options.push({ px, pz, height, sx, sy, key, score, txt, color, rotation, ny: labelPoint.y, nx: labelPoint.x });
        }
        options.sort((a, b) => a.score - b.score);
        const tags = [];
        const quota = Math.max(2, Math.round(style.limit * density * screen));
        for (const item of options) {
          if (tags.length >= quota || accepted.length >= total) break;
          const { sx, sy, txt, rotation, px, pz } = item;
          const repeat = style.repeat / Math.sqrt(density);
          if (repeat && tags.some(other => other.txt === txt && Math.hypot(other.sx - sx, other.sy - sy) < repeat)) continue;
          const text = index === 5 && /^\d+$/.test(txt) ? txt + ' m' : txt;
          let angle = 0;
          if (index === 2 && rotation) {
            const ex = px + Math.cos(rotation) * .075, ez = pz - Math.sin(rotation) * .075;
            forwardPoint.set(ex, ground(ex, ez) * exaggeration + style.lift, ez).project(camera);
            angle = Math.atan2((item.ny - forwardPoint.y) * viewportH, (forwardPoint.x - item.nx) * viewportW);
            if (angle > Math.PI / 2) angle -= Math.PI;
            if (angle < -Math.PI / 2) angle += Math.PI;
            if (Math.abs(angle) > .88) angle = 0;
          }
          const w = labelWidth(style, text), h = style.kind === 'basin' ? 19 : 16;
          const dx = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h) / 2;
          const dy = (Math.abs(Math.cos(angle)) * h + Math.abs(Math.sin(angle)) * w) / 2;
          const surface = index === 5 || index === 6 ? groundLayout(item, style, w, viewportW, viewportH) : null;
          const box = surface ? surface.bounds : { left: sx - dx, right: sx + dx, top: sy - dy, bottom: Math.max(sy + dy, sy - style.offset) };
          if (box.left < 9 || box.right > viewportW - 9 || box.top < 9 || box.bottom > viewportH - 9 ||
            ui.some(rect => overlap(box, rect, 8)) || occupied.some(rect => overlap(box, rect, gap)) ||
            terrainBlocks(px, item.height, pz)) continue;
          tags.push(item);
          occupied.push(box);
          accepted.push({ ...item, text, angle, kind: style.kind, surface });
        }
      }
    }
    visibleLabelKinds.clear();
    accepted.forEach(item => visibleLabelKinds.add(item.kind));
    previouslyPlaced.clear();
    let flatCount = 0, floatingCount = 0;
    accepted.forEach(item => {
      previouslyPlaced.add(item.key);
      if (item.surface) {
        placeGroundLabel(item, flatCount++);
        return;
      }
      const i = floatingCount++;
      let element = labelPool[i];
      if (!element) {
        element = document.createElement('span');
        $('labels').append(element);
        labelPool[i] = element;
      }
      element.hidden = false;
      element.className = 'label map-label ' + item.kind;
      if (element.textContent !== item.text) element.textContent = item.text;
      element.style.setProperty('--qgis-ink', item.color);
      element.style.transform = 'translate(' + item.sx + 'px,' + item.sy + 'px) translate(-50%,-50%) rotate(' + item.angle + 'rad)';
    });
    for (let i = floatingCount; i < labelPool.length; i++) labelPool[i].hidden = true;
    for (let i = flatCount; i < groundLabels.length; i++) groundLabels[i].visible = false;
  }


  const views = ['Vista de la isla','Cuencas hidrográficas','Zona rural y vías críticas'].map((label,i) => ({ label, target: cfg.vistas[i][0], offset: cfg.vistas[i][1] }));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let transition = null, tour = false, viewIndex = 0;
  const tourButton = $('tour');
  function setTour(value) {
    tour = value;
    tourButton.setAttribute('aria-pressed', String(value));
    tourButton.textContent = value ? '\u2161 Pausar' : '\u25b7 Recorrido';
  }

  function goTo(index, duration = 1450) {
    viewIndex = index;
    document.body.classList.toggle('detail-view', index !== 0);
    const view = views[index];
    const target = new T.Vector3(...view.target);
    target.y = ground(target.x, target.z) * exaggeration;
    const offset = new T.Vector3(...view.offset);
    if (index === 0 && camera.aspect < 1) offset.multiplyScalar(Math.min(1.85, 1 / camera.aspect));
    transition = { start: performance.now(), duration: reducedMotion.matches && !tour ? 0 : duration,
      from: camera.position.clone(), oldTarget: controls.target.clone(), target, to: target.clone().add(offset) };
    $('caption').textContent = view.label;
    document.querySelectorAll('[data-view]').forEach(button =>
      button.setAttribute('aria-pressed', String(Number(button.dataset.view) === index)));
  }

  function cancelFlight() {
    transition = null;
    setTour(false);
  }

  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    setTour(false);
    goTo(Number(button.dataset.view));
  }));
  tourButton.addEventListener('click', () => {
    if (tour) { cancelFlight(); return; }
    setTour(true);
    goTo((viewIndex + 1) % views.length, 9500);
  });
  // Measurements use projected metres (cfg.epsg). Only the drawing follows the relief.
  const measure = (() => {
    const panel=$('measurePanel'), canvas=renderer.domElement, ink=$('measureInk'), pen=ink.getContext('2d');
    const raycaster=new T.Raycaster(), seaPlane=new T.Plane(new T.Vector3(0,1,0),-sea.position.y);
    const number=new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
    const points=[], activePointers=new Set();
    let polygon=false, done=false, valid=false, press=null, path=[], lastView='';
    const distance=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);
    const kilometres=new Intl.NumberFormat('es-EC',{maximumFractionDigits:3});
    const lengthText=m=>Math.round(m)>=1000 ? kilometres.format(m/1000)+' km' : number.format(m>=100?Math.round(m):m)+' m';
    const areaText=m=>Math.round(m)>=1e6 ? kilometres.format(m/1e6)+' km²' : number.format(m>=100?Math.round(m):m)+' m²';
    function turn(a,b,c) {
      const cross=(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
      return Math.abs(cross)<1e-7 ? 0 : Math.sign(cross);
    }
    function isSimple() {
      const n=points.length, at=i=>points[i%n];
      for (let i=0;i<n;i++) {
        const a=at(i),b=at(i+1),next=at(i+2);
        if (!turn(a,b,next) && (a.x-b.x)*(next.x-b.x)+(a.z-b.z)*(next.z-b.z)>0) return false;
        for (let j=i+2;j<n;j++) {
          if (!i && j===n-1) continue;
          const c=at(j),d=at(j+1);
          if (Math.max(a.x,b.x)<Math.min(c.x,d.x)||Math.max(c.x,d.x)<Math.min(a.x,b.x)||
              Math.max(a.z,b.z)<Math.min(c.z,d.z)||Math.max(c.z,d.z)<Math.min(a.z,b.z)) continue;
          if (turn(a,b,c)*turn(a,b,d)<=0 && turn(c,d,a)*turn(c,d,b)<=0) return false;
        }
      }
      return true;
    }
    const surfacePoint=(x,z)=>new T.Vector3(x/1000,Math.max(sea.position.y,ground(x/1000,z/1000)*exaggeration),z/1000);
    // Sample the same two triangles per DEM cell as the 3D mesh, using metres
    // and the original elevation values. NoData cannot supply a height.
    const longitudinal=(()=>{
      const section=$('mProfile'), plot=$('mpPlot'), shelf=$('mpShelf');
      const narrow=matchMedia('(max-width:700px) and (min-height:600px)');
      const meter=new Intl.NumberFormat('es-EC',{maximumFractionDigits:1});
      const formatH=v=>Number.isFinite(v)?meter.format(v)+' m':'\u2014';
      const signed=v=>(v>=.05?'+':'')+meter.format(Math.abs(v)<.05?0:v);
      const left=42,right=329,top=11,base=96;
      const toCell=p=>[(p.x/(width*1000)+.5)*(grid.width-1),(p.z/(depth*1000)+.5)*(grid.height-1)];
      let nodes=[],corners=[],total=0,chainage=0,manual=false,marker=null,scaleH,drag=null;
      function mount(){
        if(narrow.matches)shelf.append(section);
        else panel.querySelector('.measure-note').before(section);
      }
      narrow.addEventListener('change',mount);mount();
      function heightAt(gx,gz){
        const x=Math.min(grid.width-2,Math.max(0,Math.floor(gx)));
        const z=Math.min(grid.height-2,Math.max(0,Math.floor(gz)));
        const u=gx-x,v=gz-z,i=z*grid.width+x;
        if (FINO && FINO.idx[i]) { const h=FINO.en(FINO.idx[i],u,v)*1000; return h<=0?null:h; }
        const triangle=u+v<=1?
          [[i,1-u-v],[i+1,u],[i+grid.width,v]]:
          [[i+grid.width+1,u+v-1],[i+1,1-v],[i+grid.width,1-u]];
        let h=0;
        for(const [index,w] of triangle){
          if(w<1e-8)continue;
          const value=elevation[index];
          if(value===-32768||value===-1)return null;
          h+=value*w/10;
        }
        return h;
      }
      function collect(){
        nodes=[];corners=[];total=0;
        for(let j=1;j<points.length;j++){
          const a=points[j-1],b=points[j],len=distance(a,b);
          const [ax,az]=toCell(a),[bx,bz]=toCell(b);
          // Within each interval bounded by grid edges and diagonals, elevation is linear.
          const cuts=[0,1];
          const tr=FINO && len<9000 ? FINO.K : 1; for(const [start,end] of [[ax*tr,bx*tr],[az*tr,bz*tr],[(ax+az)*tr,(bx+bz)*tr]]){
            const high=Math.max(start,end);
            for(let k=Math.floor(Math.min(start,end))+1;k<high;k++)cuts.push((k-start)/(end-start));
          }
          cuts.sort((a,b)=>a-b);
          let previous=-1;
          for(const t of cuts){
            if(t-previous<1e-9 || (j>1&&t===0) || (t<1 && 1-t<1e-9))continue;
            previous=t;
            const node={d:total+len*t,x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,
              h:heightAt(ax+(bx-ax)*t,az+(bz-az)*t)};
            if(nodes.length && node.d-nodes.at(-1).d<1e-7)continue;
            nodes.push(node);
          }
          total+=len;corners.push(nodes.length-1);
        }
      }
      const X=d=>left+(right-left)*d/total;
      const xy=v=>Math.round(v*100)/100;
      const txt=(x,y,s,anchor='middle')=>'<text x="'+xy(x)+'" y="'+xy(y)+'" text-anchor="'+anchor+'">'+s+'</text>';
      function paint(){
        let min=Infinity,max=-Infinity,gaps=false;
        for(const p of nodes){
          if(p.h===null){gaps=true;continue;}
          min=Math.min(min,p.h);max=Math.max(max,p.h);
        }
        const has=Number.isFinite(min),first=nodes[0],last=nodes.at(-1);
        $('mpMin').textContent=formatH(min);$('mpMax').textContent=formatH(max);
        $('mpDelta').textContent=first.h===null||last.h===null?'\u2014':signed(last.h-first.h)+' m';
        $('mpCoverage').hidden=!gaps;
        $('mpCoverage').textContent=has?'Rayado · Sin cota del terreno. Los extremos se calculan solo donde hay datos.':'El trazado queda fuera del terreno con datos de elevación.';
        const step=!has?1:max-min>=100?10:max-min>=20?5:max-min>=3?1:.2;
        const lo=has?Math.floor(min/step)*step:0;
        const hi=has?Math.max(lo+step*2,Math.ceil(max/step)*step):1;
        scaleH=h=>base-(h-lo)/(hi-lo)*(base-top);
        let svg='<defs><linearGradient id="mpAreaFill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#f8c86f" stop-opacity=".49"/><stop offset="1" stop-color="#deab51" stop-opacity=".045"/></linearGradient>'+
          '<pattern id="mpVoid" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6L6 0" stroke="#92b3bf" opacity=".4"/></pattern></defs>';
        if(has){
          for(const h of [lo,(lo+hi)/2,hi]){
            const y=xy(scaleH(h));
            svg+='<path d="M'+left+' '+y+'H'+right+'" stroke="#b5d6dd" opacity=".27"/>'+txt(left-6,y+3,meter.format(h),'end');
          }
          svg+=txt(left-6,top+16,'m','end');
        }
        let run=[],gap=null;
        function flush(){
          if(!run.length)return;
          const path='M'+run.map(p=>xy(X(p.d))+' '+xy(scaleH(p.h))).join('L');
          svg+='<path d="'+path+'V'+base+'H'+xy(X(run[0].d))+'Z" fill="url(#mpAreaFill)"/>';
          svg+='<path d="'+path+'" stroke="#ffcf79" stroke-linejoin="round" stroke-width="2.1"/>';
          if(run.length===1)svg+='<circle cx="'+xy(X(run[0].d))+'" cy="'+xy(scaleH(run[0].h))+'" r="2" fill="#ffcf79"/>';
          run=[];
        }
        for(let i=0;i<nodes.length;i++){
          const p=nodes[i];
          if(p.h===null){flush();if(gap===null)gap=X(nodes[Math.max(i-1,0)].d);}
          if(gap!==null && (p.h!==null || i===nodes.length-1)){
            svg+='<rect x="'+xy(gap)+'" y="'+top+'" width="'+xy(X(p.d)-gap)+'" height="'+(base-top)+'" fill="url(#mpVoid)"/>';
            gap=null;
          }
          if(p.h!==null)run.push(p);
        }
        flush();
        if(!has)svg+=txt((left+right)/2,56,'Sin datos de altitud');
        let prev=left;
        for(const i of corners.slice(0,-1)){
          const p=nodes[i],x=xy(X(p.d));
          if(x-prev<6 || right-x<6)continue;
          prev=x;
          svg+='<path d="M'+x+' '+top+'V'+base+'" stroke="#cee1e6" stroke-dasharray="2 4" opacity=".47"/>';
          if(p.h!==null)svg+='<circle cx="'+x+'" cy="'+xy(scaleH(p.h))+'" r="2.8" fill="#ffe6b1" stroke="#183442"/>';
        }
        for(let i=0;i<=4;i++){
          const d=i*total/4;
          const km=total>=1000;
          const label=km?kilometres.format(d/1000):number.format(total>=100?Math.round(d):d);
          svg+=txt(X(d),113,label+(i===4?(km?' km':' m'):''),i===0?'start':i===4?'end':'middle');
        }
        plot.innerHTML=svg+'<line id="mpLine" class="mp-spine" y1="5" y2="'+(base+1)+'"/><circle id="mpDot" class="mp-dot" r="4.7"/>';
        plot.setAttribute('aria-valuemax',String(total));
      }
      function locate(d,user=false){
        if(!nodes.length)return;
        if(user)manual=true;
        chainage=Math.max(0,Math.min(total,d));
        let l=0,r=nodes.length-1;
        while(l+1<r){const mid=(l+r)>>1;if(nodes[mid].d<=chainage)l=mid;else r=mid;}
        const a=nodes[l],b=nodes[r],span=b.d-a.d;
        const t=Math.max(0,Math.min(1,(chainage-a.d)/span));
        const known=a.h!==null && b.h!==null;
        const h=known?a.h+(b.h-a.h)*t:t===0?a.h:t===1?b.h:null;
        marker={x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,h};
        const x=X(chainage);
        const line=$('mpLine'),dot=$('mpDot');
        line.setAttribute('x1',x);line.setAttribute('x2',x);
        dot.style.display=h===null?'none':'';
        if(h!==null){dot.setAttribute('cx',x);dot.setAttribute('cy',scaleH(h));}
        const grade=known?signed((b.h-a.h)*100/span)+' %':'\u2014';
        $('mpDistance').textContent=lengthText(chainage);
        $('mpElevation').textContent=h===null?'Sin dato':formatH(h);
        $('mpSlope').textContent=grade;
        plot.setAttribute('aria-valuenow',String(chainage));
        plot.setAttribute('aria-valuetext',lengthText(chainage)+(h===null?' · sin cota':' · altitud '+formatH(h)+' · pendiente '+grade));
        lastView='';
        if(user)draw();
      }
      function rebuild(){
        section.hidden=polygon||points.length<2;
        if(section.hidden){
          marker=null;nodes=[];manual=false;
          if(!points.length)section.open=true;
          return;
        }
        collect();paint();
        locate(manual?chainage:total/2);
      }
      function cursor(){
        if(!marker || section.hidden || !section.open)return;
        const p=project(surfacePoint(marker.x,marker.z));
        if(!p.visible || p.x<0 || p.x>innerWidth || p.y<0 || p.y>innerHeight)return;
        pen.save();
        pen.beginPath();pen.arc(p.x,p.y,8,0,Math.PI*2);pen.fillStyle='#0b2933';pen.fill();
        pen.strokeStyle='#f2fff7';pen.lineWidth=1.8;pen.stroke();
        pen.beginPath();pen.arc(p.x,p.y,5,0,Math.PI*2);pen.fillStyle='#74f0db';pen.fill();
        const label=marker.h===null?'Sin cota':formatH(marker.h);
        pen.font='600 12px system-ui,sans-serif';pen.textAlign='center';pen.textBaseline='middle';
        const w=pen.measureText(label).width+16,h=23;
        const cx=Math.max(w/2+4,Math.min(innerWidth-w/2-4,p.x)),cy=p.y<40?p.y+26:p.y-26;
        pen.beginPath();
        if(pen.roundRect)pen.roundRect(cx-w/2,cy-h/2,w,h,6);else pen.rect(cx-w/2,cy-h/2,w,h);
        pen.fillStyle='#072a33f5';pen.fill();pen.strokeStyle='#86eedb';pen.lineWidth=1;pen.stroke();
        pen.fillStyle='#bdfff0';pen.fillText(label,cx,cy);
        pen.restore();
      }
      function pick(e){
        const box=plot.getBoundingClientRect();
        if(box.width>0)locate(((e.clientX-box.left)*340/box.width-left)*total/(right-left),true);
      }
      plot.addEventListener('pointerdown',e=>{
        if(!e.isPrimary || e.button!==0)return;
        drag=e.pointerId;plot.setPointerCapture(e.pointerId);pick(e);
      });
      plot.addEventListener('pointermove',e=>{if(e.pointerId===drag || e.pointerType==='mouse'&&!e.buttons)pick(e);});
      plot.addEventListener('lostpointercapture',()=>{drag=null;});
      plot.addEventListener('keydown',e=>{
        const step=total/(e.shiftKey?10:150);
        const keys={ArrowLeft:chainage-step,ArrowDown:chainage-step,ArrowRight:chainage+step,ArrowUp:chainage+step,Home:0,End:total};
        if(Object.prototype.hasOwnProperty.call(keys,e.key)){
          e.preventDefault();e.stopPropagation();locate(keys[e.key],true);
        }
      });
      section.addEventListener('toggle',()=>{lastView='';draw();});
      return {rebuild,cursor};
    })();
    function rebuildPath() {
      path=[];
      for (let i=0;i<points.length;i++) {
        const a=points[i],b=points[(i+1)%points.length];
        const samples=[surfacePoint(a.x,a.z)];
        if (i+1<points.length || (polygon && points.length>=3)) {
          const steps=Math.max(1,Math.ceil(distance(a,b)/12));
          for (let k=1;k<=steps;k++) samples.push(surfacePoint(a.x+(b.x-a.x)*k/steps,a.z+(b.z-a.z)*k/steps));
        }
        path.push(samples);
      }
      lastView='';
    }
    function refresh() {
      const n=points.length;
      let length=0, twiceArea=0;
      for (let i=0;i<n;i++) {
        const a=points[i],b=points[(i+1)%n];
        if (i+1<n || (polygon && n>2)) length+=distance(a,b);
        twiceArea+=a.x*b.z-a.z*b.x;
      }
      const area=Math.abs(twiceArea)/2;
      valid=polygon ? n>=3 && area>.001 && isSimple() : n>=2;
      const invalid=polygon && n>=3 && !valid;
      $('measureLine').setAttribute('aria-pressed',String(!polygon));
      $('measureShape').setAttribute('aria-pressed',String(polygon));
      $('measureLabel').textContent=polygon ? 'Área' : 'Distancia total';
      $('measureCount').textContent=n+(n===1 ? ' punto' : ' puntos');
      $('measureValue').textContent=!valid ? '\u2014' : polygon ? areaText(area) : lengthText(length);
      const extra=$('measureExtra');
      extra.hidden=!valid || (!polygon && n<3);
      extra.textContent=extra.hidden ? '' : polygon ?
        (area>=100 ? number.format(area/10000)+' ha  ·  ' : '')+'Perímetro '+lengthText(length) :
        'Último tramo '+lengthText(distance(points[n-2],points[n-1]));
      $('measureHelp').textContent=done ? 'Medición terminada. Puedes mover el mapa o iniciar otra medición.' :
        invalid ? 'Revisa los lados cruzados o alineados. Deshaz el último punto para corregirlo.' :
        polygon ? (n<3 ? 'Marca al menos tres puntos en el contorno. Arrastra para girar la vista.' :
          'Añade más puntos o toca el primero para cerrar el polígono.') :
        n<2 ? 'Marca dos o más puntos para ver la distancia y el perfil del terreno.' :
          'Añade puntos para ampliar el perfil o pulsa Terminar.';
      $('measureUndo').disabled=$('measureClear').disabled=!n;
      $('measureFinish').textContent=done ? 'Nueva' : polygon ? 'Cerrar polígono' : 'Terminar';
      $('measureFinish').disabled=!valid;
      canvas.classList.toggle('plotting',!done && !panel.hidden);
      rebuildPath();
      longitudinal.rebuild();
      draw();
    }
    // Project the sampled edges again when the camera, viewport or vertical scale changes.
    const projected=new T.Vector3(), clipped=new T.Vector3();
    function project(v) {
      projected.copy(v).project(camera);
      return {x:(projected.x+1)*innerWidth/2,y:(1-projected.y)*innerHeight/2,visible:projected.z>=-1 && projected.z<=1};
    }
    function draw() {
      if (panel.hidden) return;
      const ratio=Math.min(devicePixelRatio,2),w=innerWidth,h=innerHeight;
      const view=[w,h,ratio,...camera.matrixWorldInverse.elements,...camera.projectionMatrix.elements].join(',');
      if (view===lastView) return;
      lastView=view;
      if (ink.width!==Math.round(w*ratio)||ink.height!==Math.round(h*ratio)) {
        ink.width=Math.round(w*ratio); ink.height=Math.round(h*ratio);
      }
      pen.setTransform(ratio,0,0,ratio,0,0);
      pen.clearRect(0,0,w,h);
      if (!path.length) return;
      const stroke=(line,color,width)=>{pen.strokeStyle=color;pen.lineWidth=width;pen.stroke(line);};
      const edge=new Path2D(), closing=new Path2D(), fill=new Path2D();
      const vertices=path.map(samples=>project(samples[0]));
      const mat=camera.matrixWorldInverse.elements;
      const front=p=>-(mat[2]*p.x+mat[6]*p.y+mat[10]*p.z+mat[14])-camera.near*1.01;
      let started=false,split=false;
      path.forEach((samples,index)=>{
        const line=index===path.length-1 && !done ? closing : edge;
        for (let i=1;i<samples.length;i++) {
          const a=samples[i-1],b=samples[i],fa=front(a),fb=front(b);
          if (fa<0 && fb<0) {split=true; continue;}
          const cut=fa<0 || fb<0 ? project(clipped.lerpVectors(a,b,fa/(fa-fb))) : null;
          const p=fa<0 ? cut : project(a),q=fb<0 ? cut : project(b);
          if (!started || split || i===1) line.moveTo(p.x,p.y);
          line.lineTo(q.x,q.y);
          if (!started) fill.moveTo(p.x,p.y);
          if (split || fa<0) fill.lineTo(p.x,p.y);
          fill.lineTo(q.x,q.y); started=true;split=fb<0;
        }
      });
      if (polygon && valid) {pen.fillStyle='rgba(255,189,61,.26)';pen.fill(fill,'evenodd');}
      pen.lineCap='round';pen.lineJoin='round';
      const accent=polygon && points.length>=3 && !valid ? '#ff947c' : '#ffd16a';
      stroke(edge,'#10252ee6',5.5);stroke(edge,accent,2.8);
      pen.setLineDash([7,6]);stroke(closing,'#10252ee6',5);stroke(closing,accent,2.4);pen.setLineDash([]);
      vertices.forEach(({x,y,visible},i)=>{
        if (!visible) return;
        const r=!i || i===vertices.length-1 ? 5.8 : 4.5;
        pen.beginPath();pen.arc(x,y,r,0,Math.PI*2);
        pen.fillStyle=i ? '#fff8e8' : accent;pen.fill();
        pen.lineWidth=2.3;pen.strokeStyle='#0a2433';pen.stroke();
        if (!i && polygon && valid && !done) {
          pen.beginPath();pen.arc(x,y,10,0,Math.PI*2);pen.lineWidth=1.7;pen.strokeStyle=accent;pen.stroke();
        }
      });
      longitudinal.cursor();
    }
    function finish() {
      if (!valid) return;
      if (done) points.length=0;
      done=!done;
      refresh();
    }
    function place(event) {
      const box=canvas.getBoundingClientRect(),x=event.clientX-box.left,y=event.clientY-box.top;
      if (polygon && valid) {
        const start=project(path[0][0]);
        if (start.visible && Math.hypot(start.x-x,start.y-y)<(event.pointerType==='touch'?18:10)) { finish();return; }
      }
      camera.updateMatrixWorld(true);terrain.updateMatrixWorld(true);
      raycaster.setFromCamera({x:2*x/box.width-1,y:1-2*y/box.height},camera);
      const hit=raycaster.intersectObject(terrain,false)[0]?.point;
      const water=raycaster.ray.intersectPlane(seaPlane,new T.Vector3());
      const p=hit && hit.y>=sea.position.y ? hit : water;
      if (!p || Math.abs(p.x)>width/2 || Math.abs(p.z)>depth/2) {
        $('measureHelp').textContent='Marca un punto en la isla o en el mar cercano.';return;
      }
      const next={x:p.x*1000,z:p.z*1000};
      if (points.length && distance(points.at(-1),next)<.05) return;
      points.push(next);refresh();
    }
    canvas.addEventListener('pointerdown',e=>{
      activePointers.add(e.pointerId);
      press=!panel.hidden && !done && e.button===0 && e.isPrimary && activePointers.size===1 ?
        {id:e.pointerId,x:e.clientX,y:e.clientY} : null;
    });
    const moved=e=>Math.hypot(e.clientX-press.x,e.clientY-press.y)>(e.pointerType==='touch'?7:4);
    window.addEventListener('pointermove',e=>{if (press?.id===e.pointerId && moved(e)) press=null;},true);
    window.addEventListener('pointercancel',e=>{activePointers.delete(e.pointerId);press=null;},true);
    window.addEventListener('blur',()=>{activePointers.clear();press=null;});
    window.addEventListener('pointerup',e=>{
      activePointers.delete(e.pointerId);
      if (press?.id===e.pointerId && e.target===canvas && !panel.hidden && !done && !moved(e)) place(e);
      press=null;
    },true);
    for (const [id,mode] of [['measureLine',false],['measureShape',true]]) {
      $(id).addEventListener('click',()=>{ if (polygon!==mode) {polygon=mode;done=false;refresh();} });
    }
    $('measureFinish').addEventListener('click',finish);
    $('measureUndo').addEventListener('click',()=>{points.pop();done=false;refresh();});
    $('measureClear').addEventListener('click',()=>{points.length=0;done=false;refresh();});
    $('measureClose').addEventListener('click',()=>{openToolPanel(null);$('measureToggle').focus();});
    window.addEventListener('keydown',e=>{
      if (panel.hidden || e.defaultPrevented || e.target.matches('input,select,textarea')) return;
      if(e.key==='Enter' && e.target.closest('#mProfile'))return;
      if (e.key==='Escape') $('measureClose').click();
      if (e.key==='Backspace' || ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z')) {e.preventDefault();$('measureUndo').click();}
      if (e.key==='Enter' && !e.target.closest('button') && !done) finish();
    });
    $('exag').addEventListener('input',rebuildPath);
    function toggle(active) {
      press=null;
      ink.hidden=!active;
      document.body.classList.toggle('measuring',active);
      if (active) {cancelFlight();releaseRiverCamera();updatePlay(false);refresh();}
      else canvas.classList.remove('plotting');
    }
    return {draw,toggle};
  })();
  const toolPanels = [['toggle','layers'],['legendToggle','mapLegend'],['inunToggle','inunPanel'],['infraToggle','infraPanel'],['measureToggle','measurePanel'],['graphsToggle','graphs'],['fuentesToggle','fuentesPanel'],['realToggle','realPanel'],['satToggle','satPanel']];
  const compactWeather=matchMedia('(max-width:850px)');
  function placeWeatherCard() {
    const card=$('weatherIcons');
    if (compactWeather.matches) $('riverPlay').before(card);
    else $('measureInk').before(card);
    positionMapControls();
  }
  function positionMapControls() {
    const top=Math.ceil($('mast').getBoundingClientRect().bottom)+8;
    document.documentElement.style.setProperty('--wx-top',top+'px');
    const bottom = innerHeight - $('timelineBar').getBoundingClientRect().top + 8;
    document.documentElement.style.setProperty('--dock-bottom',bottom+'px');
  }
  const mapControlsLayout = new ResizeObserver(positionMapControls);
  mapControlsLayout.observe($('mast'));
  mapControlsLayout.observe($('weatherIcons'));
  mapControlsLayout.observe($('timelineBar'));
  addEventListener('resize',positionMapControls);
  compactWeather.addEventListener('change',placeWeatherCard);
  placeWeatherCard();
  function openToolPanel(active) {
    toolPanels.forEach(([button,panel]) => {
      $(panel).hidden = panel !== active;
      $(button).setAttribute('aria-expanded',String(panel === active));
    });
    measure.toggle(active==='measurePanel');
    graphs.show(active==='graphs');
    panelFuentes.show(active==='fuentesPanel');
    sat.show(active==='satPanel');
  }
  toolPanels.forEach(([button,panel]) => {
    $(button).addEventListener('click', () => openToolPanel($(panel).hidden ? panel : null));
  });
  $('exag').addEventListener('input', () => {
    exaggeration = Number($('exag').value);
    terrain.scale.y = exaggeration;
    cartography.scale.y = exaggeration;
    $('exagValue').value = exaggeration.toLocaleString('es-EC') + '×';
  });
  $('north').addEventListener('click', () => {
    cancelFlight();
    const offset = camera.position.clone().sub(controls.target);
    camera.position.set(controls.target.x, camera.position.y,
      controls.target.z + Math.hypot(offset.x, offset.z));
    controls.update();
  });
  function zoom(factor) {
    cancelFlight();
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength((T.MathUtils || T.Math).clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(offset);
    controls.update();
  }
  $('zoomIn').addEventListener('click', () => zoom(.72));
  $('zoomOut').addEventListener('click', () => zoom(1 / .72));
  controls.addEventListener('start', cancelFlight);
  renderer.domElement.addEventListener('keydown', event => {
    if (event.key === '+' || event.key === '=') zoom(.72);
    if (event.key === '-') zoom(1 / .72);
  });
  function resize() {
    if (!innerWidth || !innerHeight) return;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  }
  addEventListener('resize', resize);
  resize();

  const hydroGroup = new T.Group();
  scene.add(hydroGroup);
  const hydroWater = new T.Group();
  hydroGroup.add(hydroWater);
  const riverOrders = ['#83e8dd', '#45bbf0', '#177ae7', '#1f4fc4'];
  const progressInput = $('riverTimeline');
  const riverTime = { value: 0 }, riverPulse = { value: 0 }, riverWidth = { value: 1 };
  const displayNumber = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 });
  const prelude = .235, coastStart = .965;
  const travelProgress = ratio => prelude + ratio * (coastStart - prelude);
  const landHeight = (x, z) => Math.max(0, ground(x, z) * exaggeration);
  const routeData = atlas.cuencas.map(datos => new NUCLEO.Cuenca(datos));
  let route, routeStages = [], activeStage;
  const currentRiverMeshes = new Map();
  let coastMesh, basinOutline;
  let playhead = 0, playing = false, follow = true, lastRiverFrame = 0;
  let fly = null, dampedTarget = null;
  let lastExaggeration = exaggeration;
  const rainCapacity = 4200;
  const clouds = new T.Group();
  hydroGroup.add(clouds);
  let rain, drops = [], cloudBanks = [], cloudStart = 0, wave, tracer;
  const probe = new T.Vector3();
  const zoomVector = new T.Vector3();
  const chapterDescriptions = {
    rain: 'La lluvia cae sobre la parte alta. Parte se infiltra y parte escurre ladera abajo hacia las cabeceras.',
    source: 'Los primeros cauces forman la red de orden 1. La pendiente guía el agua hacia los valles.',
    sea: 'El cauce llega a la costa y entrega el agua al mar. El tramo final luminoso indica la conexión aproximada con la orilla.'
  };

  const liveMeshes = new Map();
  const liveClock = { value: 0 }, liveWidth = { value: 1 };
  const flowFormatter = new Intl.NumberFormat('es-EC',{maximumSignificantDigits:3});
  const weatherFormatter = new Intl.DateTimeFormat('es-EC',{
    timeZone:'Pacific/Galapagos',dateStyle:'short',timeStyle:'short'
  });
  let liveWeather = null, weatherLoading = false;
  let weatherSeries = [], weatherIndex = 0, latestWeatherStamp = 0, followWeatherNow = true;
  const hourSeconds=3600, daySeconds=86400, localOffset=21600;
  const weatherRanges = {
    day:{days:1,ahead:48,group:'hour'},week:{days:7,ahead:168,group:'hour'},
    month:{months:1,ahead:168,group:'day'},year:{months:12,ahead:168,group:'month'},
    threeYears:{months:36,ahead:168,group:'month'},fiveYears:{months:60,ahead:168,group:'month'}
  };
  const shortWeatherDate = new Intl.DateTimeFormat('es-EC',{
    timeZone:'Pacific/Galapagos',day:'numeric',month:'short',year:'numeric'
  });
  const weatherDate = $('weatherDate'), weatherRange = $('weatherRange'), selectorLluvia = $('gEscenario');
  let queuedWeatherRefresh = false, loadedWeatherQuery='';
  const weatherChart = $('weatherChart');
  const weatherHour = $('weatherHour');
  const weatherGraph = {left:47,right:12};
  const minutePlaybackSeconds=60;
  const minuteLeadSeconds=6;
  let fullRiverSeconds=null, coastTravelSeconds=0;
  let routeVelocityProfile=[], arrivalSections=[];

  // ---------------------------------------------------------------- estado del modelo
  // datosClima: lluvia horaria por punto. filas: intervalos de la barra del tiempo. modelo: caudales de la cuenca elegida.
  const par={...NUCLEO.base,cn:[...NUCLEO.base.cn]};
  let datosClima=null, armador=null, modelo=null, lluviaCuenca=null, estadoRio=null, humedadSMAP=null, humedadElegida=null, escenaActual=null;
  const consulta=()=>selectorLluvia.value!=='vivo' ? selectorLluvia.value : [weatherRange.value,weatherDate.value].join('|');

  // Tormentas de diseño: curva IDF del INAMHI, estación San Cristóbal M0221 (mm/h), en bloques alternos de una hora.
  const IDF={minutos:[5,30,60,120,360,1440],2:[68.6,37.2,29.4,22.6,9.7,3.317],5:[86.6,46.9,37,29.9,12.8,4.396],10:[103.2,56,44.2,37,15.9,5.442],25:[130.2,70.6,55.7,49.1,21,7.213],50:[155.3,84.2,66.4,60.8,26,8.929],100:[185.1,100.4,79.2,75.2,32.2,11.05]};
  const PERIODOS=[2,5,10,25,50,100];
  function laminaIDF(T,horas) {
    const x=Math.log(Math.max(5,Math.min(1440,horas*60))), d=IDF.minutos.map(Math.log), y=IDF[T].map(Math.log);
    let i=1;
    while (i<d.length-1 && d[i]<x) i++;
    return Math.exp(y[i-1]+(y[i]-y[i-1])*(x-d[i-1])/(d[i]-d[i-1]))*horas;
  }
  function tormenta(T) {
    const capas=Array.from({length:24},(_,k)=>laminaIDF(T,k+1)-(k?laminaIDF(T,k):0)), out=new Float32Array(48);
    capas.forEach((v,k)=>{ out[12+(k%2?-(k+1)/2:k/2)]=Math.max(0,v); });
    return out;
  }
  // Periodo de retorno aproximado de una lámina medida a nivel del mar
  function retorno(mm,horas) {
    if (horas>24 || !(mm>0)) return '';
    const l=PERIODOS.map(T=>laminaIDF(T,horas));
    if (mm<l[0]*.9) return '';
    if (mm>=l.at(-1)) return 'más de 100 años de periodo de retorno';
    const i=Math.max(1,l.findIndex(v=>v>mm));
    if (mm<l[0]) return 'cerca de 2 años de periodo de retorno';
    return 'entre '+PERIODOS[i-1]+' y '+PERIODOS[i]+' años de periodo de retorno';
  }
  const eventos=atlas.comunes.eventos;
  // Un escenario devuelve una serie horaria con la misma forma que los datos en vivo.
  function escenario(id) {
    const n=atlas.puntos.length;
    if (id.startsWith('T')) {
      const T=Number(id.slice(1)), p=tormenta(T), t0=0;
      return {nombre:'Tormenta de diseño · '+T+' años',diseno:true,datos:{t0,n:p.length,P:Array.from({length:n},()=>p),meteo:Array.from({length:n},()=>[]),origen:new Uint8Array(p.length),cubre:new Uint8Array(p.length).fill(1),lista:atlas.puntos},desde:0,humedad:.5};
    }
    const e=eventos.find(x=>x.id===id);
    e.p ??= Float32Array.from(e.mm[cfg.clave],v=>v/10);
    return {nombre:e.nombre,datos:{t0:e.t0,n:e.p.length,P:Array.from({length:n},()=>e.p),meteo:Array.from({length:n},()=>[]),origen:new Uint8Array(e.p.length).fill(32),cubre:new Uint8Array(e.p.length).fill(1),lista:atlas.puntos},desde:e.previo,humedad:e.humedad[cfg.clave]};
  }

  const cnEn=z=>par.cn[z<150?0:z<300?1:z<450?2:z<600?3:4];
  // Lluvia de cada punto (o del punto pedido más cercano, si la serie larga usa menos puntos)
  function porPunto(datos) {
    if (datos.lista===atlas.puntos || datos.lista.length===atlas.puntos.length) return datos.P;
    return atlas.puntos.map(p=>{ let m=0,b=1e12; datos.lista.forEach((q,k)=>{ const d=(p.x-q.x)**2+(p.z-q.z)**2; if (d<b) { b=d; m=k; } }); return datos.P[m]; });
  }
  function pesosSitio(cuenca,x,z,datos) {
    const lista=datos.lista, w=new Float32Array(lista.length), ids=new Set(cuenca.pm.map(([i])=>i));
    let s=0;
    lista.forEach((p,k)=>{ if (lista.length===atlas.puntos.length && !ids.has(p.i)) return; w[k]=1/Math.max(1e6,(x-p.x)**2+(z-p.z)**2); s+=w[k]; });
    return w.map(v=>v/s);
  }
  // Calcula lluvia, escorrentía y caudales de la cuenca elegida para todos los intervalos
  function prepararCuenca() {
    modelo=null; estadoRio=null;
    if (!datosClima || !weatherSeries.length || !route) return;
    const {n,meteo}=datosClima, filas=weatherSeries, P=porPunto(datosClima), sub=n<=1300?4:1;
    lluviaCuenca=route.lluvia(P);
    const grupo=new Int32Array(n).fill(-1);
    filas.forEach((f,g)=>{ for (let h=f.i0;h<=f.i1;h++) if (h>=0&&h<n) grupo[h]=g; });
    const humedad=humedadElegida ?? datosClima.humedad ?? humedadSMAP?.w ?? .4;
    modelo=route.simular(lluviaCuenca,{par,humedad,sub,grupo,grupos:filas.length});
    modelo.humedad=humedad;
    const total=route.ab.reduce((a,b)=>a+b,0), F=route.zb.map(NUCLEO.altitud), alta=route.ab.reduce((s,a,b)=>s+a*F[b],0)/total;
    const sitios=route.sitios.map(([x,z,alt])=>{
      const w=pesosSitio(route,x,z,datosClima), p=new Float32Array(n);
      w.forEach((v,k)=>{ if (v>0) for (let h=0;h<n;h++) p[h]+=v*datosClima.P[k][h]; });
      return {w,p,alt,F:NUCLEO.altitud(alt),e:NUCLEO.escorrentia(p,alt,cnEn(alt),par,humedad,1).q};
    });
    modelo.exceso=Array.from({length:n},(_,h)=>{ let s=0; route.ab.forEach((a,b)=>{ const f=modelo.franjas[b]; if (f) for (let k=0;k<sub;k++) s+=a*f.q[h*sub+k]; }); return s/total; });
    const acumulado=modelo.franjas.map(f=>{ const o=new Float32Array(n+1); if (f) for (let h=0;h<n;h++) { let s=0; for (let k=0;k<sub;k++) s+=f.q[h*sub+k]; o[h+1]=o[h]+s; } return o; });
    filas.forEach((f,g)=>{
      const horas=[];
      for (let h=Math.max(0,f.i0);h<=Math.min(n-1,f.i1);h++) if (datosClima.cubre[h]) horas.push(h);
      f.count=horas.length;
      if (!horas.length) { f.points=f.stats=null; f.meanRain=null; return; }
      f.points=sitios.map(s=>{
        const m=horas.map(h=>{ const o={}; let c=0; for (const k of ['nube','temp','viento','dia','sol','este','sur']) o[k]=0; s.w.forEach((v,k)=>{ const x=v>0&&meteo[k]?.[h]; if (!x || !Number.isFinite(x.temp)) return; c+=v; o.nube+=v*(x.nube||0); o.temp+=v*(x.temp-.0065*(s.alt-(x.alt||0))); o.viento+=v*(x.viento||0); o.dia+=v*(x.dia||0); o.sol+=v*(x.sol||0); const a=(x.dir||0)*Math.PI/180; o.este-=v*Math.sin(a)*(x.viento||0); o.sur+=v*Math.cos(a)*(x.viento||0); }); if (!c) return null; for (const k in o) o[k]/=c; return o; }).filter(Boolean);
        const media=k=>m.length ? m.reduce((t,x)=>t+x[k],0)/m.length : null;
        return {rain:horas.reduce((t,h)=>t+s.p[h]*s.F,0),temperatureHours:m.length,
          weather:{cloud:media('nube'),temperature:media('temp'),wind:media('viento'),east:media('este') ?? 0,south:media('sur') ?? 0,daylight:media('dia'),solar:media('sol'),
            effectiveRain:horas.reduce((t,h)=>t+s.e[h],0)/horas.length,wetness:0}};
      });
      f.meanRain=horas.reduce((t,h)=>t+lluviaCuenca[h],0)*alta;
      f.escorrentia=horas.reduce((t,h)=>t+modelo.exceso[h],0);
      f.origen=horas.reduce((t,h)=>t|datosClima.origen[h],0);
      // agua disponible para las charcas: escorrentía de las últimas 48 horas, por franja
      f.charcas=acumulado.map(a=>a[f.i1+1]-a[Math.max(0,f.i1-47)]);
      f.q=modelo.max.subarray(g*route.n,(g+1)*route.n);
      f.stats=orderStatistics(f.q);
    });
    INUN?.serie();
  }

  function velocityProfileFor(route) {
    return route.path.slice(0,-1).map(([x,z,start,order],i)=>({start,end:route.path[i+1][2],order,reach:route.reachIds[i],area:route.t.A[route.reachIds[i]]}))
      .filter(segment=>segment.end>segment.start);
  }
  function buildRouteVelocityProfile() {
    routeVelocityProfile=velocityProfileFor(route);
    arrivalSections=[];
    routeVelocityProfile.forEach(segment=>{
      let section=arrivalSections.at(-1);
      if (!section || section.reach!==segment.reach || section.order!==segment.order) {
        section={...segment,index:arrivalSections.length+1};
        arrivalSections.push(section);
      } else {
        section.end=segment.end;
      }
      segment.arrivalSection=section;
    });
  }

  function routeSegmentAt(meters) {
    let low=0,high=routeVelocityProfile.length;
    while(low<high) {
      const mid=Math.floor((low+high)/2);
      if(routeVelocityProfile[mid].end<=meters+1e-6) low=mid+1;
      else high=mid;
    }
    return routeVelocityProfile[low];
  }

  function segmentVelocity(segment) {
    if (!segment || !estadoRio) return null;
    return estadoRio.v[segment.reach];
  }

  function durationText(seconds) {
    if (seconds===null) return 'Sin estimación';
    if (!Number.isFinite(seconds)) return 'Sin llegada';
    let whole=Math.ceil(Math.max(0,seconds)-1e-8);
    const hours=Math.floor(whole/3600), minutes=Math.floor(whole%3600/60);
    if (hours>=24) return Math.floor(hours/24)+' d '+hours%24+' h';
    if (hours) return hours+' h '+minutes+' min';
    if (minutes) return minutes+' min '+whole%60+' s';
    return whole+' s';
  }

  function updateArrivalTimes() {
    const body=$('riverArrivalRows');
    body.replaceChildren();
    fullRiverSeconds=null;
    coastTravelSeconds=0;
    const enabled=Boolean(liveWeather && estadoRio);
    const panel=$('riverArrivalPanel');
    panel.hidden=!enabled;
    if (!enabled) {
      $('riverTotalReadout').textContent='';
      $('riverArrivalReadout').textContent='';
      updatePlaybackReadout();
      return;
    }
    let elapsed=0;
    for (const section of arrivalSections) {
      const speed=segmentVelocity(section);
      const duration=speed===null ? null : speed>0 ? (section.end-section.start)/speed : Infinity;
      if (elapsed!==null) elapsed=duration===null ? null : elapsed+duration;
      section.duration=duration;
      const row=body.insertRow();
      const heading=document.createElement('th');
      heading.scope='row';
      heading.textContent=section.index+' · Orden '+section.order;
      row.append(heading);
      [displayNumber.format(section.end-section.start)+' m',
        speed===0 ? 'Sin flujo' : durationText(duration),durationText(elapsed)]
        .forEach(value=>{row.insertCell().textContent=value;});
    }
    const outletTime=elapsed;
    const connector=route.sea ? Math.hypot(route.sea[0]-route.outlet[0],route.sea[1]-route.outlet[1]) : 0;
    if (connector>0 && elapsed!==null && Number.isFinite(elapsed)) {
      const exitSpeed=segmentVelocity(arrivalSections.at(-1));
      coastTravelSeconds=exitSpeed>0 ? connector/exitSpeed : 0;
      elapsed=exitSpeed===null ? null : exitSpeed>0 ? elapsed+coastTravelSeconds : Infinity;
    }
    fullRiverSeconds=elapsed;
    updatePlaybackReadout();
    const destination=connector>0 ? 'conexión con el mar' : 'salida del río';
    const total=Number.isFinite(elapsed) ? 'Tiempo total estimado · '+durationText(elapsed) : 'El cauce principal no lleva agua en todo su recorrido';
    $('riverTotalReadout').textContent=total;
    $('riverArrivalSummary').textContent=total+' · Del nacimiento a la '+destination+'.'+
      (connector>0 && Number.isFinite(elapsed) ? ' Hasta la salida del río: '+durationText(outletTime)+
        '. El enlace al mar usa la velocidad del último tramo.' : '');
  }

  function waterPlaybackRate() {
    if ($('riverSpeed').value==='1') return 1;
    if (!(fullRiverSeconds>0 && Number.isFinite(fullRiverSeconds))) return 1;
    return fullRiverSeconds/(minutePlaybackSeconds-minuteLeadSeconds);
  }

  // Sin agua en el cauce, el recorrido se muestra como guía a ritmo constante.
  const recorridoGuia=()=>!(fullRiverSeconds>0 && Number.isFinite(fullRiverSeconds));
  function updatePlaybackReadout() {
    const minute=$('riverSpeed').value==='minute';
    $('riverPlaybackReadout').textContent=recorridoGuia() ? 'Recorrido ilustrativo · 1 min' :
      !minute ? 'Reproducción · 1× de la velocidad estimada' :
      'Reproducción · 1 min · '+flowFormatter.format(waterPlaybackRate())+'× durante el flujo';
  }

  function advanceWater(dt) {
    const minute=$('riverSpeed').value==='minute';
    if (recorridoGuia()) {
      playhead=Math.min(1,playhead+dt/minutePlaybackSeconds);
      return;
    }
    const playback=waterPlaybackRate();
    let remaining=dt;
    if(playhead<prelude) {
      if (!minute) {
        playhead=prelude;
      } else {
        const spent=Math.min(remaining,(prelude-playhead)*minuteLeadSeconds/prelude);
        playhead=Math.min(prelude,playhead+spent*prelude/minuteLeadSeconds);
        remaining-=spent;
        if (remaining<=1e-8) return;
      }
    }
    if (playhead<coastStart) {
      let meters=(playhead-prelude)/(coastStart-prelude)*route.length;
      while(remaining>1e-8 && meters<route.length-1e-6) {
        const segment=routeSegmentAt(meters);
        const speed=segmentVelocity(segment);
        if (!(speed>0)) {
          updatePlay(false);
          break;
        }
        const rate=speed*playback;
        const distance=segment.end-meters;
        const elapsed=Math.min(remaining,distance/rate);
        meters=Math.min(segment.end,meters+rate*elapsed);
        remaining-=elapsed;
      }
      playhead=meters>=route.length-1e-6 ? coastStart : travelProgress(meters/route.length);
    }
    if (playhead>=coastStart) {
      if (coastTravelSeconds>0) {
        playhead=Math.min(1,playhead+remaining*playback/coastTravelSeconds*(1-coastStart));
        const secondsLeft=(1-playhead)/(1-coastStart)*coastTravelSeconds/playback;
        if (secondsLeft<(minute ? .02 : .00001)) playhead=1;
      } else playhead=1;
    }
  }

  // Ríos con el caudal y la velocidad de cada tramo en los vértices
  function makeLiveMesh(order,reaches) {
    const pos=[], offsets=[], along=[], faces=[], tramos=[];
    const widths=[.0035,.005,.0075,.0105];
    for (const reach of reaches) {
      const points=route.puntos(reach), inicio=pos.length/3;
      let travelled=0;
      for (let i=1; i<points.length; i++) {
        const [ax,az]=points[i-1], [bx,bz]=points[i];
        const dx=bx-ax, dz=bz-az, distance=Math.hypot(dx,dz);
        if (distance<.1) continue;
        const nx=-dz/distance*widths[order-1], nz=dx/distance*widths[order-1];
        const samples=Math.ceil(distance/20);
        const start=pos.length/3;
        for (let j=0; j<=samples; j++) {
          const t=j/samples, x=(ax+dx*t)/1000, z=(az+dz*t)/1000, y=ground(x,z)+.009;
          pos.push(x,y,z,x,y,z);
          offsets.push(nx,nz,-nx,-nz);
          along.push(travelled+distance*t,travelled+distance*t);
          if (j) {
            const k=start+j*2;
            faces.push(k-2,k-1,k,k,k-1,k+1);
          }
        }
        travelled+=distance;
      }
      tramos.push([reach,inicio,pos.length/3]);
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geo.setAttribute('offsets',new T.Float32BufferAttribute(offsets,2));
    geo.setAttribute('along',new T.Float32BufferAttribute(along,1));
    geo.setAttribute('state',new T.Float32BufferAttribute(new Float32Array(pos.length/3*2),2));
    geo.setIndex(faces);
    const mesh=new T.Mesh(geo,new T.ShaderMaterial({
      uniforms:{clock:liveClock,exaggeration:hydroHeight,width:liveWidth},
      transparent:true,depthWrite:false,side:T.DoubleSide,
      vertexShader:[
        'attribute vec2 offsets,state; attribute float along;',
        'uniform float exaggeration,width;',
        'varying float q,way,velocity;',
        'void main(){q=state.x; velocity=state.y; way=along; vec3 p=position;',
        'p.xz+=offsets*width*(.78+min(3.4,sqrt(q)*.9)); p.y*=exaggeration;',
        'gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}'
      ].join('\n'),
      fragmentShader:[
        'uniform float clock; varying float q,way,velocity;',
        'void main(){float wet=smoothstep(0.,.035,q);',
        'float t=clamp(velocity*.25,0.,1.)*3.;',
        'vec3 a=vec3(.161,.376,.839),b=vec3(.161,.796,.729),c=vec3(1.,.765,.302),d=vec3(.976,.424,.259);',
        'vec3 color=t<1.?mix(a,b,t):(t<2.?mix(b,c,t-1.):mix(c,d,t-2.));',
        'float wave=pow(.5+.5*cos((way-clock*velocity)*.092),7.);',
        'vec3 current=mix(color,vec3(.91,.99,1.),wave*.29*wet);',
        'gl_FragColor=vec4(mix(vec3(.24,.39,.47),current,smoothstep(0.,.003,q)),mix(.25,.96,wet));}'
      ].join('\n')
    }));
    mesh.visible=false;
    mesh.frustumCulled=false;
    mesh.renderOrder=5.95;
    mesh.userData.tramos=tramos;
    hydroGroup.add(mesh);
    REAL?.adoptaRio(mesh);
    return mesh;
  }
  function pintarRios() {
    for (const mesh of liveMeshes.values()) {
      const {array}=mesh.geometry.attributes.state;
      for (const [reach,a,b] of mesh.userData.tramos) {
        const q=estadoRio?.q[reach] || 0, v=estadoRio?.v[reach] || 0;
        for (let i=a;i<b;i++) { array[2*i]=q; array[2*i+1]=v; }
      }
      mesh.geometry.attributes.state.needsUpdate=true;
    }
  }

  const weatherFields=['wetness','cloud','temperature','wind','east','south','daylight','solar','effectiveRain'];
  let reachesByOrder=[[],[],[],[]], basinWeights=[1/3,1/3,1/3], basinAtmosphere=null;

  function basinWeatherValue(points,getValue) {
    let value=0,weight=0;
    points.forEach((point,i)=>{
      const reading=getValue(point);
      if (Number.isFinite(reading)) {
        value+=reading*basinWeights[i];
        weight+=basinWeights[i];
      }
    });
    return weight ? value/weight : null;
  }

  // En una simulación la tarjeta muestra lluvia y caudal: no hay temperatura ni viento que mostrar
  function tarjetaEscenario(card,condition,reading,metric) {
    const previas=weatherSeries.slice(Math.max(0,weatherIndex-23),weatherIndex+1), q=reading.q?.[route.salida] ?? null, n=q===null ? null : route.nivel(route.salida,q,par);
    card.innerHTML='<div class="wx-current">'+condition.icon+'<div class="wx-condition"><strong>'+condition.label+'</strong><span id="wxPlace"></span></div>'+
      '<div class="wx-temp"><span class="wx-temp-label">Caudal en la salida</span>'+wxSVG(wxDrop)+wxValue(q,'m³/s')+'</div></div><div class="wx-data">'+
      metric(wxDrop,'Lluvia',reading.meanRain,'mm')+metric(wxCloud,'En 24 h',previas.reduce((s,f)=>s+(f.meanRain||0),0),'mm')+
      metric(wxFlujo,'Escorrentía',reading.escorrentia,'mm')+metric(wxNivel,n?.e>0?'Desborde':'Calado',n ? Math.round((n.e>0?n.e:n.h)*100) : null,'cm')+'</div><div class="wx-info"></div>';
    card.lastElementChild.textContent=escenaActual?.nombre || '';
    $('wxPlace').textContent=route.basin.name+' · Simulación';
    delete card.dataset.solar;
    graphs.setSun(null,'sin dato');
    card.title=weatherHour.getAttribute('aria-valuetext') || '';
    $('basinWeather').textContent='';
  }
  const wxFlujo='<path d="M5 12h20m-7-7 7 7-7 7M12 28h20m-7-7 7 7-7 7" stroke="#8fd6ff" stroke-width="2.8"/>';
  const wxNivel='<path d="M4 9l6 22h20l6-22" stroke="#d9b48a" stroke-width="2.6"/><path d="M9 20q4-3 7 0t7 0 7 0" stroke="#68cbff" stroke-width="2.8"/>';
  let wxRevision=0,solarTimer;
  const solarCache=new Map();
  const wxNumber=new Intl.NumberFormat('es-EC',{maximumFractionDigits:1});
  function wxValue(value,unit) {
    if (!Number.isFinite(value)) return '\u2014';
    let shown=wxNumber.format(value);
    if (unit==='mm') shown=value>0 && value<.01 ? '&lt;0,01' : flowFormatter.format(value);
    if (unit==='W/m²' || unit==='%') shown=String(Math.round(value));
    return shown+' <small>'+unit+'</small>';
  }
  // Local vector symbols keep the same appearance on desktop and mobile.
  function wxSVG(body) {
    return '<svg class="wx-icon" aria-hidden="true" viewBox="0 0 40 40" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.3">'+body+'</svg>';
  }
  function wxSky(night,energy) {
    if (night) return '<path d="M27 4A16 16 0 1 0 36 28 17 17 0 0 1 27 4Z" fill="#deedff" stroke="#b4d3ff" stroke-width="1"/><path d="M30 11v7m-3.5-3.5h7M20 5v4m-2-2h4" stroke="#ffdd97" stroke-width="1.7"/>';
    const r=Number.isFinite(energy) ? Math.min(10,6+Math.sqrt(Math.max(0,energy)/900)*4) : 9;
    let rays='';
    for (let i=0;i<8;i++) rays+='<path stroke="#ffe096" transform="rotate('+i*45+' 20 20)" d="M20 2v'+(16-r)+'"/>';
    return rays+'<circle cx="20" cy="20" r="'+r+'" fill="#ffcc67" stroke="#ffe099" stroke-width="1.3"/>';
  }
  const wxCloud='<path d="M10 30C.5 30 .8 17 9 16A10.6 10.6 0 0 1 29.7 17C39.4 16.5 40 30 30 30Z" fill="#c0ddea" stroke="#e6f6ff" stroke-width="1.5"/>';
  const wxGust='<path d="M4 13h19c8 0 7-11 0-9-2 .6-3 2-3 3M2 20h31c6 0 6-9 1-9M7 27h16c7 0 7 10 0 10-2 0-4-1-4-3" stroke="#84e3db" stroke-width="3"/>';
  const wxDrop='<path d="M20 3C18 9 7 18 7 24a13 13 0 1 0 26 0C33 18 23 9 20 3Z" fill="#55baf1" stroke="#a7e2ff"/><path d="M13 25q0 5 5 6" stroke="#e9fcff"/>';
  const wxThermometer='<path d="M16 24V9a4 4 0 0 1 8 0v15a8 8 0 1 1-8 0Z" stroke="#ffcf8c"/><path d="M20 13v16" stroke="#f4a960" stroke-width="3"/><circle cx="20" cy="30" r="4" fill="#f4a960"/>';
  const wxNoData='<circle cx="20" cy="20" r="14" stroke="#a0b4bd"/><path d="M13 20h14" stroke="#b8d2db"/>';
  function wxCondition(w,reading,solar) {
    const hourly=reading.total===1,night=hourly && w.daylight===0;
    const sky=wxSky(night,solar);
    const cloud=w.cloud;
    let image,label;
    if (w.rate>=.01 || (!hourly && w.rate>0)) {
      const count=w.rate>=2.5 ? 4 : w.rate>=.5 ? 3 : 2;
      image='<g transform="translate(0 -5)">'+wxCloud+'</g>';
      for(let i=0;i<count;i++) image+='<path d="M'+(13+i*17/(count-1))+' 29l-3 '+(i%2?5:8)+'" stroke="#68cbff" stroke-width="2.8"/>';
      label=!hourly ? 'Con lluvia' : w.rate<.5 ? 'Lluvia ligera' : 'Lluvia';
    } else if (!Number.isFinite(cloud)) {
      image=wxNoData;label=reading.phase==='Escenario' ? 'Sin lluvia' : 'Sin dato de nubes';
    } else if (cloud>=80) {
      image='<g transform="translate(1 -5) scale(.91)" opacity=".55">'+wxCloud+'</g><g transform="translate(0 3)">'+wxCloud+'</g>';
      label='Nublado';
    } else if (cloud>=20) {
      image='<g transform="translate(1 0) scale(.72)">'+sky+'</g><g transform="translate(3 8) scale(.92)">'+wxCloud+'</g>';
      label='Parcialmente nublado';
    } else {image=sky;label=night ? 'Noche despejada' : 'Despejado';}
    if (hourly && w.rate>0 && w.rate<.01) {
      label='Trazas de lluvia';
      image+='<path d="M31 30q-7 7-1 8 6 0 1-8" fill="#62c7ff" stroke="#b3e4ff" stroke-width=".8"/>';
    }
    return {icon:wxSVG(image),label,night};
  }
  function wxRender(reading,satellite=null) {
    const w=basinAtmosphere;
    if (!w || !reading?.points) return;
    const solar=satellite ? basinWeatherValue(satellite.values,value=>value) : w.solar;
    const condition=wxCondition(w,reading,solar);
    const model=reading.phase==='Escenario' ? 'escenario' : datosClima?.modelo==='era5' ? 'ERA5' : nombreOrigen(reading.origen || 0) || 'modelo';
    const source=satellite ? 'GOES-19'+(satellite.count<reading.total ? ' ('+satellite.count+'/'+reading.total+' h)' : '') :
      Number.isFinite(solar) ? 'IFS' : 'sin dato';
    const metric=(icon,label,value,unit)=>'<div class="wx-item">'+wxSVG(icon)+'<span>'+label+'</span><b>'+wxValue(value,unit)+'</b></div>';
    const card=$('weatherIcons');
    card.hidden=false;
    if (reading.phase==='Escenario') { tarjetaEscenario(card,condition,reading,metric); return; }
    card.innerHTML='<div class="wx-current">'+condition.icon+'<div class="wx-condition"><strong>'+condition.label+
      '</strong><span id="wxPlace"></span></div><div class="wx-temp"><span class="wx-temp-label">'+
      (reading.total>1 ? 'Temperatura media a 2 m' : 'Temperatura a 2 m')+'</span>'+
      wxSVG(wxThermometer)+wxValue(w.temperature,'°C')+'</div></div>'+
      '<div class="wx-data">'+metric(wxDrop,'Lluvia',reading.meanRain,'mm')+metric(wxCloud,'Nubes',w.cloud,'%')+
      metric(wxGust,'Viento',w.wind,'km/h')+metric(wxSky(condition.night,solar),'Radiación',solar,'W/m²')+'</div>'+
      '<div class="wx-info">Tiempo · '+model+' &nbsp; | &nbsp; Radiación · '+source+
      (reading.total>1 ? '<br>Lluvia acumulada y promedios del intervalo.' : '')+'</div>';
    $('wxPlace').textContent=route.basin.name+' · '+reading.phase;
    const previous=weatherSeries[weatherIndex-1];
    if (reading.total===1 && previous?.total===1 && previous.points &&
        previous.stamp+hourSeconds===reading.stamp && Number.isFinite(w.temperature)) {
      const last=basinWeatherValue(previous.points,p=>p.weather?.temperature);
      if (Number.isFinite(last)) {
        const change=Math.round((w.temperature-last)*10)/10;
        const trend=document.createElement('div');
        trend.textContent=change===0 ? 'Sin cambio térmico en la última hora' :
          'Cambio en 1 h · '+(change>0?'+':'')+wxNumber.format(change)+' °C';
        card.querySelector('.wx-temp').append(trend);
        trend.className='wx-temp-label';
      }
    }
    card.dataset.solar=satellite?'GOES-19':model;
    graphs.setSun(solar,source);
    card.title=weatherHour.getAttribute('aria-valuetext') || reading.phase;
    $('basinWeather').textContent='';
  }
  // La radiación de GOES-19 se pide aparte y no frena el resto.
  const firstGOES=Date.UTC(2025,3,7)/1000;
  async function satelliteFor(reading) {
    if (reading.phase!=='Actual' && reading.phase!=='Anterior' || reading.stamp<firstGOES || reading.until-reading.stamp>40*daySeconds) return null;
    const p=atlas.puntos[route.pm[0][0]], start=Math.max(firstGOES,Math.min(reading.stamp,latestWeatherStamp-2*daySeconds)), end=reading.until;
    const key=p.i+'|'+dateISO(start)+'/'+dateISO(end);
    let entry=solarCache.get(key);
    if (!entry || performance.now()-entry.at>=900000) {
      const q=new URLSearchParams({latitude:p.lat,longitude:p.lon,hourly:'shortwave_radiation',models:'noaa_goes19',start_date:dateISO(start),end_date:dateISO(end),timeformat:'unixtime',timezone:'GMT'});
      const promise=fetch('https://satellite-api.open-meteo.com/v1/archive?'+q,{signal:AbortSignal.timeout(30000)}).then(r=>r.ok?r.json():null).then(d=>{
        if (!d) return null;
        const byTime=new Map();
        d.hourly.time.forEach((stamp,i)=>{ const value=d.hourly.shortwave_radiation[i]; if (Number.isFinite(value) && value>=0) byTime.set(stamp,value); });
        if (byTime.size) CLIMA.marcar('goes','bien',Math.max(...byTime.keys()));
        return byTime;
      }).catch(()=>null);
      entry={at:performance.now(),promise};
      solarCache.set(key,entry);
      if (solarCache.size>12) solarCache.delete(solarCache.keys().next().value);
    }
    const mapa=await entry.promise;
    if (!mapa) return null;
    let suma=0,count=0;
    for (let stamp=reading.stamp;stamp<=reading.until;stamp+=hourSeconds) if (mapa.has(stamp)) { suma+=mapa.get(stamp); count++; }
    if (!count || count<.9*reading.total) return null;
    return {values:[suma/count,suma/count,suma/count],count};
  }
  function syncWeatherIcons(reading) {
    const revision=++wxRevision;
    clearTimeout(solarTimer);
    if (!basinAtmosphere || !reading?.points) {
      $('weatherIcons').hidden=true;
      $('weatherIcons').replaceChildren();
      delete $('weatherIcons').dataset.solar;
      return;
    }
    wxRender(reading);
    if (reading.phase==='Pronóstico' || reading.phase==='Escenario' || reading.stamp<firstGOES) return;
    solarTimer=setTimeout(async()=>{
      const data=await satelliteFor(reading);
      if (data && revision===wxRevision && weatherSeries[weatherIndex]===reading && basinAtmosphere) wxRender(reading,data);
    },160);
  }
  function updateBasinWeather() {
    const reading=loadedWeatherQuery===consulta() ? weatherSeries[weatherIndex] : null;
    basinAtmosphere=null;
    setLocalMeteo(reading);
    const status=$('basinWeather');
    if (!reading?.points) {
      syncWeatherIcons(null);
      status.textContent=!weatherLoading ? 'Sin datos meteorológicos para este intervalo.' : '';
      return;
    }
    basinAtmosphere=Object.fromEntries(weatherFields.map(key=>
      [key,basinWeatherValue(reading.points,point=>point.weather?.[key])]));
    basinAtmosphere.rate=reading.meanRain/Math.max(1,reading.count);
    syncWeatherIcons(reading);
  }

  function updateBasinReaches() {
    reachesByOrder=[1,2,3,4].map(order=>Array.from(route.t.ord.keys()).filter(i=>route.t.ord[i]===order));
    liveMeshes.forEach(mesh=>{hydroGroup.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();});
    liveMeshes.clear();
    reachesByOrder.forEach((items,i)=>{
      if(items.length) liveMeshes.set(i+1,makeLiveMesh(i+1,items));
    });
    moverSitios();
    prepararCuenca();
    if (weatherSeries.length) selectWeatherHour(weatherIndex,followWeatherNow);
    else { updateBasinWeather(); updateArrivalTimes(); }
    graphs.schedule();
  }

  function orderStatistics(q) {
    return reachesByOrder.map(reaches => {
      const flows=reaches.map(i=>q[i]).sort((a,b)=>a-b), speeds=reaches.map(i=>route.nivel(i,q[i],par).v).sort((a,b)=>a-b);
      const mid=Math.floor(flows.length/2);
      const median=values=>!values.length ? 0 : values.length%2 ? values[mid] : (values[mid-1]+values[mid])/2;
      return {count:flows.length,median:median(flows),max:flows.at(-1) ?? 0,speed:median(speeds)};
    });
  }

  function dateISO(stamp) {
    return new Date(stamp*1000).toISOString().slice(0,10);
  }

  function rangeStart(end,range) {
    if (range.days) return end-range.days*daySeconds;
    const date = new Date(end*1000);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth()-range.months);
    const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    date.setUTCDate(Math.min(day,last));
    return date.getTime()/1000;
  }

  // Intervalos de la barra del tiempo: horas, días o meses
  function construirFilas(datos,{ini,fin,ahora,grupo,escena}) {
    const bins=new Map();
    for (let stamp=ini;stamp<=fin;stamp+=hourSeconds) {
      const phase=escena ? 'Escenario' : stamp>ahora ? 'Pronóstico' : stamp===ahora ? 'Actual' : 'Anterior', iso=dateISO(stamp-localOffset);
      const period=grupo==='hour' || phase==='Actual' ? stamp : grupo==='day' ? iso : phase==='Pronóstico' ? 'pronóstico' : iso.slice(0,7);
      const key=phase+':'+period, i=Math.round((stamp-datos.t0)/hourSeconds);
      let bin=bins.get(key);
      if (!bin) { bin={stamp,until:stamp,phase,total:0,count:0,i0:i,i1:i,points:null,stats:null,meanRain:null}; if (escena?.diseno) bin.hora=i; bins.set(key,bin); }
      bin.until=stamp; bin.i1=i; bin.total++;
    }
    return [...bins.values()];
  }
  // Pone una serie nueva en la barra del tiempo y recalcula la cuenca
  function aplicarSerie(datos,periodo,query) {
    const selectedStamp=loadedWeatherQuery===query ? weatherSeries[weatherIndex]?.stamp : null;
    datosClima=datos;
    weatherSeries=construirFilas(datos,periodo);
    loadedWeatherQuery=query;
    latestWeatherStamp=periodo.ahora;
    escenaActual=periodo.escena || null;
    prepararCuenca();
    weatherHour.max=weatherSeries.length-1;
    $('weatherTimeline').hidden=false;
    $('weatherStart').textContent=fechaCorta(weatherSeries[0].stamp,weatherSeries[0]);
    $('weatherEnd').textContent=fechaCorta(weatherSeries.at(-1).until,weatherSeries.at(-1));
    const latest=weatherSeries.findIndex(row=>row.phase==='Actual');
    $('weatherNow').disabled=latest<0 && !weatherDate.value;
    let indice=latest;
    if (periodo.escena || latest<0) { // en un escenario o fecha pasada se abre la hora de mayor caudal
      let m=-1;
      weatherSeries.forEach((f,i)=>{ const q=f.q?.[route.salida] ?? -1; if (q>m) { m=q; indice=i; } });
    }
    const restored=selectedStamp===null ? -1 : weatherSeries.findIndex(row=>row.stamp<=selectedStamp && row.until>=selectedStamp);
    selectWeatherHour(followWeatherNow && latest>=0 || restored<0 ? Math.max(0,indice) : restored,followWeatherNow && !periodo.escena);
    positionMapControls();
  }
  const fechaCorta=(stamp,row)=>row?.hora!==undefined ? 'Hora '+Math.round(stamp/hourSeconds) : shortWeatherDate.format(stamp*1000);

  function drawWeatherChart() {
    if ($('weatherTimeline').hidden || !weatherSeries.length) return;
    const width = weatherChart.clientWidth, height = weatherChart.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio,2);
    weatherChart.width = width*pixelRatio;
    weatherChart.height = height*pixelRatio;
    const ctx = weatherChart.getContext('2d');
    ctx.scale(pixelRatio,pixelRatio);
    const left = weatherGraph.left, right = width-weatherGraph.right, plotWidth = right-left;
    const x = i => left+(i+.5)*plotWidth/weatherSeries.length;
    const rainBase = 44, flowBase = height-10, flowTop = 54;
    const maxRain = Math.max(.1,...weatherSeries.map(row=>row.meanRain ?? 0));
    const maxFlow = Math.max(.01,...weatherSeries.flatMap(row=>row.stats?.map(stat=>stat.median) ?? []));
    const forecastIndex = weatherSeries.findIndex(row=>row.phase==='Pronóstico');
    const forecastStart = forecastIndex < 0 ? right : left+forecastIndex*plotWidth/weatherSeries.length;
    ctx.fillStyle = '#122f3b';
    if (forecastIndex>=0) ctx.fillRect(forecastStart,0,right-forecastStart,height);
    ctx.font = '9px system-ui';
    ctx.fillStyle = '#c8e3e6';
    ctx.fillText('mm',5,12);
    ctx.fillText(flowFormatter.format(maxRain),5,24);
    ctx.fillText('m³/s',5,61);
    ctx.fillText(flowFormatter.format(maxFlow),5,73);
    ctx.strokeStyle = '#426473';
    ctx.beginPath();
    ctx.moveTo(left,rainBase);ctx.lineTo(right,rainBase);
    ctx.moveTo(left,flowBase);ctx.lineTo(right,flowBase);
    ctx.moveTo(forecastStart,0);ctx.lineTo(forecastStart,height);
    ctx.stroke();
    ctx.fillStyle = '#a3daff';
    const bar = Math.max(1,plotWidth/weatherSeries.length*.72);
    weatherSeries.forEach((row,i) => {
      if (row.meanRain === null) return;
      const amount = row.meanRain/maxRain*33;
      ctx.fillRect(x(i)-bar/2,rainBase-amount,bar,amount);
    });
    riverOrders.forEach((color,order) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      let started = false;
      weatherSeries.forEach((row,i) => {
        if (!row.stats) { started=false; return; }
        const y = flowBase-row.stats[order].median/maxFlow*(flowBase-flowTop);
        if (!started) ctx.moveTo(x(i),y);
        else ctx.lineTo(x(i),y);
        started = true;
      });
      ctx.stroke();
    });
    ctx.strokeStyle = '#fff3bb';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x(weatherIndex),1);ctx.lineTo(x(weatherIndex),height-2);ctx.stroke();
  }

  function selectWeatherHour(index, followNow = false) {
    if (!weatherSeries.length) return;
    followWeatherNow = followNow;
    weatherIndex = Math.min(weatherSeries.length-1,Math.max(0,index));
    weatherHour.value = weatherIndex;
    const reading = weatherSeries[weatherIndex];
    liveWeather = reading.points;
    estadoRio=null;
    if (reading.q) {
      const n=route.n, h=new Float32Array(n), e=new Float32Array(n), v=new Float32Array(n);
      for (let i=0;i<n;i++) { const s=route.nivel(i,reading.q[i],par); h[i]=s.h; e[i]=s.e; v[i]=reading.q[i]>.001 ? s.v : 0; }
      estadoRio={q:reading.q,h,e,v};
    }
    const span = reading.hora!==undefined ? 'hora '+(reading.hora+1) : reading.stamp===reading.until ? weatherFormatter.format(reading.stamp*1000) :
      shortWeatherDate.format(reading.stamp*1000) +
      (dateISO(reading.stamp-localOffset)===dateISO(reading.until-localOffset) ? '' :
        ' \u2013 '+shortWeatherDate.format(reading.until*1000));
    const label = reading.phase+' · '+span;
    weatherHour.setAttribute('aria-valuetext',label);
    $('weatherStamp').textContent = label + (reading.points ? (reading.count<reading.total ?
        ' · '+reading.count+'/'+reading.total+' h disponibles' : '') : ' · Sin datos');
    $('liveResults').caption.textContent = reading.total>1 ?
      'Caudal máximo del periodo por tramo · m³/s' : 'Caudal estimado por tramo · m³/s';
    $('liveResults').hidden = !reading.points;
    if (reading.points) showLiveWeather(reading.stats);
    pintarRios();
    pintarAgua();
    updateBasinWeather();
    updateArrivalTimes();
    drawWeatherChart();
    updateContours();
    satelite.hora(reading);
    graphs.schedule();
  }

  // Tres sitios de referencia (tercio bajo, medio y alto de la cuenca) reparten lluvia, nubes y escorrentía en el mapa.
  let isohyetSamples=[[0,0],[1,0],[0,1]];
  const sitiosUniform={value:[new T.Vector2(0,0),new T.Vector2(1,0),new T.Vector2(0,1)]};
  function moverSitios() {
    isohyetSamples=route.sitios.map(([x,z])=>[x,z]);
    isohyetSamples.forEach(([x,z],i)=>sitiosUniform.value[i].set(x/1000,z/1000));
  }
  function meteoWeights(x,z) {
    const values=isohyetSamples.map(([sx,sz])=>1/Math.max(1,(x*1000-sx)**2+(z*1000-sz)**2));
    const total=values[0]+values[1]+values[2];
    return values.map(value=>value/total);
  }
  const localValue = (weights,values) => weights[0]*values[0]+weights[1]*values[1]+weights[2]*values[2];
  const weatherUniform = values => ({value:new T.Vector3(...values)});
  const localRunoff=weatherUniform([0,0,0]);
  const useMeteoPattern={value:1};
  const meteoShader = [
    'uniform vec2 sitios[3];',
    'vec3 meteoWeights(vec2 p){vec2 d0=p-sitios[0],d1=p-sitios[1],d2=p-sitios[2];',
    'vec3 weights=1./max(vec3(.000001),vec3(dot(d0,d0),dot(d1,d1),dot(d2,d2)));',
    'return weights/(weights.x+weights.y+weights.z);}'
  ].join(' ');
  let localMeteo=null;
  function setLocalMeteo(reading) {
    if (!reading?.points) {
      localMeteo=null;
      localRunoff.value.set(0,0,0);
      return;
    }
    const points=reading.points;
    localMeteo=Object.fromEntries(['cloud','east','south'].map(key=>[key, points.map(point=>point.weather?.[key] ?? (key==='cloud' ? point.rain>0 ? 85 : 10 : 0))]));
    localMeteo.rain=points.map(point=>point.rain/Math.max(1,reading.count));
    localRunoff.value.fromArray(points.map(point=>Math.min(1,Math.sqrt(Math.max(0,point.weather.effectiveRain)/3))));
  }

  const isohyetColors = [
    [228,239,243],[195,225,234],[153,207,224],[105,181,210],[66,150,193],
    [44,118,173],[34,87,150],[32,59,122],[30,37,91]
  ];
  const makeGradient = colors => Array.from({length:512},(_,i)=>{
    const position=i/511*(colors.length-1);
    const left=Math.floor(position);
    const right=Math.min(left+1,colors.length-1);
    const fraction=position-left;
    return colors[left].map((value,channel)=>
      Math.round(value+(colors[right][channel]-value)*fraction));
  });
  const isohyetGradient=makeGradient(isohyetColors);
  const thermalGradient=makeGradient(thermalColors.map(hex=>
    [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16))));
  const isohyetGradientCSS='linear-gradient(90deg,'+
    isohyetColors.map(color=>'rgb('+color.join(',')+')').join(',')+')';
  const contourMeshes = [];
  const contourVariation = .05;

  function contourClasses(min,max) {
    const preferred=(max-min)/6;
    const magnitude=10**Math.floor(Math.log10(preferred));
    const step=[1,2,2.5,5,10].map(value=>value*magnitude)
      .find(value=>value>=preferred);
    const first=Math.floor(min/step+1e-9);
    const last=Math.ceil(max/step-1e-9);
    return Array.from({length:last-first+1},(_,i)=>
      Number(((first+i)*step).toPrecision(12)));
  }

  let contourResolution=512, contourZoomTimer, contourLocalRange;
  function updateContourZoom(scale) {
    if (!contourMeshes.length) return;
    const levels=[256,512,1024];
    const limits=[65000,30000];
    let index=levels.indexOf(contourResolution);
    while (index<2 && scale<limits[index]*.88) index++;
    while (index>0 && scale>limits[index-1]*1.12) index--;
    const target=levels[index];
    if (target===contourResolution) {
      clearTimeout(contourZoomTimer);
      contourZoomTimer=undefined;
      return;
    }
    if (contourZoomTimer!==undefined) return;
    contourZoomTimer=setTimeout(()=>{
      contourZoomTimer=undefined;
      if (!contourMeshes.length) return;
      contourResolution=target;
      updateContours(true);
    },120);
  }

  // Lámina apoyada en los nodos del relieve: isoyetas, isotermas y agua sobre el terreno
  function manto(x0,z0,x1,z1,mapa,alza,material={}) {
    const px=2*HX/(grid.width-1), pz=2*HZ/(grid.height-1);
    const c0=Math.max(0,Math.floor((x0+HX)/px)), c1=Math.min(grid.width-1,Math.ceil((x1+HX)/px)), f0=Math.max(0,Math.floor((z0+HZ)/pz)), f1=Math.min(grid.height-1,Math.ceil((z1+HZ)/pz));
    const geo=new (T.PlaneBufferGeometry || T.PlaneGeometry)(1,1,c1-c0,f1-f0), {position,uv}=geo.attributes, ancho=c1-c0+1;
    for (let i=0;i<position.count;i++) {
      const x=-HX+(c0+i%ancho)*px, z=-HZ+(f0+Math.floor(i/ancho))*pz;
      position.setXYZ(i,x/1000,ground(x/1000,z/1000)+alza,z/1000);
      uv.setXY(i,(x-x0)/(x1-x0),1-(z-z0)/(z1-z0));
    }
    geo.deleteAttribute('normal');
    const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({map:mapa,transparent:true,alphaTest:.03,depthWrite:false,side:T.DoubleSide,...material}));
    mesh.scale.y=exaggeration;
    mesh.frustumCulled=false;
    return mesh;
  }

  function updateContours(preserveRange = false) {
    if (preserveRange !== true) contourLocalRange=null;
    for (const mesh of contourMeshes.splice(0)) {
      hydroGroup.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.map.dispose();
      mesh.material.dispose();
    }
    const status=$('contourStatus');
    status.replaceChildren();
    const layer=$('contourLayer').value;
    if (layer==='off') return;
    const thermal=layer==='temperature';
    const unit=thermal ? ' °C' : ' mm';
    const palette=thermal ? thermalGradient : isohyetGradient;
    if (loadedWeatherQuery!==consulta()) {
      status.textContent=weatherLoading ? 'Cargando datos del periodo\u2026' : 'Sin datos para este periodo.';
      return;
    }
    const fullRange=$('contourPeriod').value==='range';
    const intervals=fullRange ? weatherSeries : weatherSeries.slice(weatherIndex,weatherIndex+1);
    const covered=intervals.reduce((sum,row)=>sum+row.count,0);
    const total=intervals.reduce((sum,row)=>sum+row.total,0);
    if (!route?.rings?.length || !covered) {
      status.textContent=(thermal ? 'Isotermas' : 'Isoyetas')+' sin datos para este periodo.';
      return;
    }
    // Valores llevados al nivel del mar en cada punto; el relieve los devuelve a su altitud.
    const cerca=new Set(route.pm.map(([i])=>i)), {P,meteo,lista,cubre}=datosClima, samples=[];
    lista.forEach((p,k)=>{
      if (lista.length===atlas.puntos.length && !cerca.has(p.i)) return;
      let sum=0,hours=0;
      for (const row of intervals) for (let h=Math.max(0,row.i0);h<=Math.min(cubre.length-1,row.i1);h++) {
        if (!cubre[h]) continue;
        if (thermal) { const m=meteo[k]?.[h]; if (!m || !Number.isFinite(m.temp)) continue; sum+=m.temp+.0065*(m.alt || 0); hours++; }
        else { sum+=P[k][h]; hours++; }
      }
      if (hours) samples.push({x:p.x,z:p.z,value:thermal ? sum/hours : sum});
    });
    if (!samples.length) {
      status.textContent=thermal ? 'La lluvia elegida no incluye temperatura.' : 'Sin datos de lluvia para este periodo.';
      return;
    }
    const first=intervals[0],last=intervals.at(-1);
    const label=first.hora!==undefined ? (first===last ? 'Hora '+(first.hora+1) : 'Horas '+(first.hora+1)+' a '+(last.hora+1)) : first.stamp===last.until ? weatherFormatter.format(first.stamp*1000)
      : weatherFormatter.format(first.stamp*1000)+' \u2013 '+weatherFormatter.format(last.until*1000);
    const includesForecast=intervals.some(row=>row.phase==='Pronóstico' && row.count);

    const corners=route.rings.flat();
    const [xs,zs]=[0,1].map(axis=>corners.map(point=>point[axis]));
    const x0=Math.min(...xs),z0=Math.min(...zs),spanX=Math.max(...xs)-x0,spanZ=Math.max(...zs)-z0;
    const canvas=document.createElement('canvas');
    const largest=Math.max(spanX,spanZ);
    const textureSize=span=>Math.max(32,2**Math.ceil(Math.log2(contourResolution*span/largest)));
    canvas.width=textureSize(spanX);
    canvas.height=textureSize(spanZ);
    const ctx=canvas.getContext('2d');
    ctx.beginPath();
    route.rings.forEach(ring=>{
      ring.forEach(([x,z],i)=>{
        const px=(x-x0)/spanX*canvas.width,pz=(z-z0)/spanZ*canvas.height;
        if(i) ctx.lineTo(px,pz); else ctx.moveTo(px,pz);
      });
      ctx.closePath();
    });
    ctx.fill('evenodd');
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const values=new Float32Array(canvas.width*canvas.height);
    let min=Infinity,max=-Infinity;
    for (let j=0;j<canvas.height;j++) for (let i=0;i<canvas.width;i++) {
      const index=j*canvas.width+i;
      if (!pixels.data[index*4+3]) continue;
      const x=x0+(i+.5)*spanX/canvas.width,z=z0+(j+.5)*spanZ/canvas.height;
      let sum=0,weight=0;
      for (const sample of samples) {
        const w=1/Math.max(1e6,(x-sample.x)**2+(z-sample.z)**2);
        sum+=sample.value*w;
        weight+=w;
      }
      const alt=Math.max(0,ground(x/1000,z/1000)*1000);
      const value=thermal ? sum/weight-.0065*alt : sum/weight*NUCLEO.altitud(alt);
      values[index]=value;
      min=Math.min(min,value);
      max=Math.max(max,value);
    }
    if (!Number.isFinite(min)) return;
    if (contourLocalRange) [min,max]=contourLocalRange;
    else contourLocalRange=[min,max];
    const spread=max-min;
    const uniform=spread<contourVariation;
    const cuts=uniform ? [] : contourClasses(min,max);
    const bands=cuts.length-1;
    const formatContour=new Intl.NumberFormat('es-EC',{
      maximumFractionDigits: uniform ? 2 : Math.min(4,Math.max(1,Math.ceil(-Math.log10(cuts[1]-cuts[0]))+1))
    });
    // El tono depende de la lámina real (una llovizna se ve pálida) y conserva el contraste dentro de la cuenca
    const plena=Math.log1p(60*Math.max(1,weatherSeries[weatherIndex]?.total || 1)**.35), techo=thermal ? 1 : Math.min(1,Math.log1p(Math.max(0,max))/plena);
    const tono=f=>thermal ? f : techo*(.45+.55*f);
    const uniformTone=thermal ? .5 : max>=contourVariation ? techo : 0;
    // con agua sobre el terreno la lluvia se dibuja más tenue para que se distinga la inundación
    const fuerza=!thermal && $('floodToggle').checked && agua?.hay[0] ? .45 : 1;
    const paletteSpan=uniform ? 1 : cuts.at(-1)-cuts[0];
    for (let i=0;i<values.length;i++) {
      const index=i*4;
      if (!pixels.data[index+3]) continue;
      if (!thermal && values[i]===0) {
        pixels.data[index+3]=0;
        continue;
      }
      const fraction=uniform ? 0 : Math.max(0,Math.min(1,(values[i]-cuts[0])/paletteSpan));
      const tone=uniform ? uniformTone : tono(fraction);
      const color=palette[Math.round(tone*(palette.length-1))];
      pixels.data.set(color,index);
      pixels.data[index+3]=Math.round(pixels.data[index+3]*(thermal ? .56+.24*tone : (.36+.42*tone)*fuerza));
    }
    ctx.putImageData(pixels,0,0);
    const texture=new T.CanvasTexture(canvas);
    texture.minFilter=T.LinearMipmapLinearFilter || T.LinearMipMapLinearFilter;
    texture.magFilter=T.LinearFilter;
    texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    const mesh=manto(x0,z0,x0+spanX,z0+spanZ,texture,.0018);
    // Terrain contour ribbons draw at order 2 in the detail view.
    mesh.renderOrder=1.9;
    mesh.userData.mapRect=[midX+x0,midY-z0-spanZ,midX+x0+spanX,midY-z0];
    hydroGroup.add(mesh);
    contourMeshes.push(mesh);
    if (!uniform) {
      const ramp=document.createElement('div');
      ramp.className='isohyet-ramp';
      ramp.style.setProperty('--isohyet-gradient',thermal ? thermalGradientCSS : 'linear-gradient(90deg,'+Array.from({length:7},(_,i)=>'rgb('+Array.from(palette[Math.round(tono(i/6)*(palette.length-1))]).slice(0,3).join(',')+')').join(',')+')');
      ramp.setAttribute('aria-label',thermal ? 'Degradado local de temperatura, de menor a mayor' : 'Degradado local de precipitación acumulada, de menor a mayor');
      for (let i=0;i<bands;i++) {
        const swatch=document.createElement('span');
        const from=formatContour.format(cuts[i]);
        const to=formatContour.format(cuts[i+1]);
        const interval=from+'\u2013'+(i<bands-1?'<':'')+to+unit;
        swatch.textContent=from;
        swatch.title=interval;
        swatch.setAttribute('aria-label',interval);
        ramp.append(swatch);
      }
      const end=document.createElement('span');
      end.className='isohyet-end';
      end.textContent=formatContour.format(cuts.at(-1))+unit;
      ramp.append(end);
      status.append(ramp,'En la cuenca · '+formatContour.format(min)+'\u2013'+formatContour.format(max)+unit,
        document.createElement('br'));
    } else {
      const bar=document.createElement('div');
      bar.className='isohyet-ramp';
      const color=palette[Math.round(uniformTone*(palette.length-1))];
      const dry=!thermal && max===0;
      bar.style.setProperty('--isohyet-gradient',dry ? 'transparent' : 'rgb('+color.join(',')+')');
      const mean=(min+max)/2;
      const value=!thermal && mean>0 && formatContour.format(mean)===formatContour.format(0)
        ? '<'+formatContour.format(.01) : formatContour.format(mean);
      status.append(bar,dry ? '0 mm · Sin precipitación (transparente)' :
        'Sin contraste espacial distinguible · '+value+unit,document.createElement('br'));
    }
    status.append(label+(includesForecast?' · Incluye pronóstico':''));
    if (thermal) {
      status.append(document.createElement('br'),(total===1 ? 'Temperatura del aire a 2 m' : 'Temperatura media del aire a 2 m')+' · '+route.basin.name+' · baja 6,5 °C por km de altitud');
    } else {
      const mar=samples.reduce((s,q)=>s+q.value,0)/samples.length, veces=retorno(mar,total);
      status.append((covered<total?' · '+covered+'/'+total+' h disponibles':''),document.createElement('br'),
        'Aumenta 14 % por cada 100 m de altitud'+(veces && mar>=1 ? ' · '+veces : '')+'.');
    }
  }

  function showLiveWeather(stats) {
    const body = $('liveResults').tBodies[0];
    body.replaceChildren();
    for (const order of [1,2,3,4]) {
      const {count,median,max,speed} = stats[order-1];
      if (!count) continue;
      const row = body.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = order;
      heading.style.color = riverOrders[order-1];
      row.append(heading);
      [count,median,max,speed].forEach(value => {
        row.insertCell().textContent = flowFormatter.format(value);
      });
    }
    $('liveResults').hidden = false;
  }

  async function refreshLiveWeather(reload = false) {
    if (weatherLoading) {
      queuedWeatherRefresh=true;
      if (loadedWeatherQuery!==consulta()) updateContours();
      return;
    }
    const query=consulta(), id=selectorLluvia.value;
    if (loadedWeatherQuery!==query) {
      $('weatherTimeline').hidden=$('liveResults').hidden=true;
      syncWeatherIcons(null);
      basinAtmosphere=null;
    }
    const status = $('liveFlowStatus');
    const button = $('liveRefresh');
    weatherLoading = button.disabled = true;
    if (loadedWeatherQuery!==query) updateContours();
    status.textContent = 'Cargando datos del periodo\u2026';
    $('weatherTimeline').setAttribute('aria-busy','true');
    graphs.schedule();
    try {
      if (id!=='vivo') {
        if (loadedWeatherQuery!==query || reload) {
          const e=escenario(id), {datos}=e;
          armador=null;
          followWeatherNow=false;
          aplicarSerie({...datos,humedad:e.humedad},{ini:datos.t0+e.desde*hourSeconds,fin:datos.t0+(datos.n-1)*hourSeconds,ahora:Date.now()/1000,grupo:'hour',escena:e},query);
          $('gFuente').textContent=status.textContent=e.nombre+'. '+(e.diseno ? 'Lluvia de 24 h según la curva IDF del INAMHI, igual en toda la isla, más 24 h sin lluvia.' :
            CLIMA.red.some(x=>x.isla===cfg.clave&&x.diario) ? 'Total diario medido en estaciones, repartido por horas con satélite y modelos. Igual en toda la isla.' : 'Estimada con modelos, satélite y estaciones de otras islas. Igual en toda la isla.');
        }
      } else {
        const range=weatherRanges[weatherRange.value], finalDay=weatherDate.value, ahora=CLIMA.ahoraHora();
        weatherDate.max=dateISO(ahora-localOffset);
        const end=finalDay ? Math.min(ahora,Date.parse(finalDay+'T23:00:00-06:00')/1000+hourSeconds) : ahora;
        const ini=rangeStart(end,range)+hourSeconds, fin=finalDay && end<ahora ? end : ahora+range.ahead*hourSeconds;
        const largo=(fin-ini)/daySeconds>45, lista=largo ? cfg.largos.map(i=>atlas.puntos[i]) : atlas.puntos;
        const s=await CLIMA.serie(ini-(largo?5:14)*daySeconds,fin,{lista,sat:!largo});
        if (query!==consulta()) return;
        const periodo={ini,fin,ahora,grupo:range.group};
        armador=()=>({...s.armar(),lista});
        aplicarSerie(armador(),periodo,query);
        const repetir=()=>{ if (query===consulta() && loadedWeatherQuery===query && armador) aplicarSerie(armador(),periodo,query); };
        repetirVivo=repetir;
        describirFuentes();
        CLIMA.humedadSuelo(s.t0).then(h=>{ humedadSMAP=h; if (h) { repetir(); describirFuentes(); } });
        if (!largo) CLIMA.lluviaSatelite(Math.max(ini-daySeconds,end-9*daySeconds),end,()=>repetir()).then(n=>{ if (n) { repetir(); describirFuentes(); sat.update(true); } });
      }
      sat.ok();
      sat.update(true);
    } catch (error) {
      console.warn(error);
      if (query!==consulta()) return;
      sat.fail();
      const cacheValid = loadedWeatherQuery===query && weatherSeries.length>0;
      if (!cacheValid) { liveWeather=null; estadoRio=null; weatherSeries=[]; datosClima=null; pintarRios(); pintarAgua(); updateContours(); updateBasinWeather(); updateArrivalTimes(); }
      $('weatherTimeline').hidden = !cacheValid;
      $('liveResults').hidden = !cacheValid || !liveWeather;
      $('gFuente').textContent = status.textContent = cacheValid ? 'Última hora conservada · '+
        weatherFormatter.format(latestWeatherStamp*1000)+' (Galápagos).'
        : 'Sin conexión con los datos meteorológicos. Puedes simular una lluvia real o una tormenta de diseño.';
    } finally {
      weatherLoading = button.disabled = false;
      sat.update(true);
      if (loadedWeatherQuery!==query && !queuedWeatherRefresh) updateContours();
      $('weatherTimeline').setAttribute('aria-busy','false');
      graphs.schedule();
      if (queuedWeatherRefresh || query!==consulta()) {
        queuedWeatherRefresh=false;
        refreshLiveWeather(true);
      }
    }
  }
  let repetirVivo=()=>{};
  const nombreOrigen=o=>[o&3 ? (o&3)===3 ? 'IFS + ICON' : o&1 ? 'IFS' : 'ICON' : '',o&4?'IMERG':'',o&56?'estaciones':''].filter(Boolean).join(' + ');
  function describirFuentes() {
    if (selectorLluvia.value!=='vivo' || !datosClima) return;
    const todas=weatherSeries.filter(f=>f.phase!=='Pronóstico').reduce((t,f)=>t|(f.origen||0),0);
    $('gFuente').textContent=$('liveFlowStatus').textContent='Lluvia combinada: '+(datosClima.modelo==='era5'?'ERA5':nombreOrigen(todas).replace('estaciones','estaciones locales'))+'. Actualizado '+weatherFormatter.format(Date.now())+' (Galápagos).'+
      (humedadSMAP ? ' Humedad inicial del suelo SMAP: '+Math.round(humedadSMAP.w*100)+' % ('+humedadSMAP.dia.split('-').reverse().join('/')+').' : '');
  }

  function waterMaterial(color, connection = false) {
    return new T.ShaderMaterial({
      uniforms: {
        color: { value: new T.Color(color) }, progress: riverTime, pulse: riverPulse, width: riverWidth,
        coast: { value: connection ? 1 : 0 }, exaggeration: hydroHeight
      },
      transparent: true, depthWrite: false, side: T.DoubleSide,
      vertexShader: [
        'attribute vec2 broaden; attribute vec2 phase; uniform float width, exaggeration;',
        'varying float toSea; varying float arrival;',
        'void main(){vec3 p=position; p.xz+=broaden*width;p.y*=exaggeration;',
        'toSea=phase.x;arrival=phase.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 color;uniform float progress,pulse,coast;varying float toSea,arrival;',
        'void main(){',
        'float llega=smoothstep(-.006,.004,progress-arrival);',
        'float wave=pow(.5+.5*sin(toSea*.044+pulse*7.),7.);',
        'float edge=coast>.5?step(.16,fract(toSea*.12)):1.;',
        'float a=mix(.35,.98,llega)*edge;',
        'gl_FragColor=vec4(mix(color,vec3(.84,.99,1.),llega*(.19+wave*.69)),a);}'
      ].join('\n')
    });
  }
  const hydroHeight = { value: exaggeration };

  function flowMesh(route, order, coast = false) {
    const rows = coast ? route.connector : route.red(order);
    if (!rows || !rows.length) return null;
    const pos = [], widen = [], phases = [], faces = [];
    for (const [ax, az, bx, bz, , downA, downB] of rows) {
      const dx = (bx - ax) / 1000, dz = (bz - az) / 1000;
      const length = Math.hypot(dx, dz);
      if (length < .0001) continue;
      const half = coast ? .011 : [.006, .009, .016, .022][order - 1];
      const nx = -dz / length * half, nz = dx / length * half;
      const samples = Math.ceil(length / .012);
      const start = pos.length / 3;
      for (let k = 0; k <= samples; k++) {
        const t = k / samples, x = ax / 1000 + dx * t, z = az / 1000 + dz * t;
        const toSea = downA + (downB - downA) * t;
        const y = coast ? Math.max(0, ground(x, z)) + .002 : ground(x, z) + .0065;
        const progress = coast ? coastStart + .032 * t : travelProgress(Math.max(0, 1 - toSea / route.length));
        pos.push(x, y, z, x, y, z);
        widen.push(nx, nz, -nx, -nz);
        phases.push(toSea, progress, toSea, progress);
        if (k) {
          const i = start + 2 * k;
          faces.push(i - 2, i - 1, i, i, i - 1, i + 1);
        }
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('broaden', new T.Float32BufferAttribute(widen, 2));
    geo.setAttribute('phase', new T.Float32BufferAttribute(phases, 2));
    geo.setIndex(faces);
    const object = new T.Mesh(geo, waterMaterial(coast ? '#b0f7ff' : riverOrders[order - 1], coast));
    object.frustumCulled = false;
    object.renderOrder = 5.7;
    return object;
  }

  function boundaryMesh(rings) {
    if (!rings?.length) return null;
    const paths = rings.map(ring => ring.flat());
    const object = makeRibbons(paths, {
      line_color: '241,199,126,255', line_width: '1.2', line_style: 'dash',
      use_custom_dash: '1', customdash: '9;6'
    }, { rise: .004, thickness: 0, opacity: .86 });
    if (object) object.renderOrder = 3.4;
    return object;
  }

  function makeCloudTexture(variant) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 144;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    const lobes = [];
    for (let i = 0; i < 10; i++) {
      const x = .12 + i * .083;
      const rise = Math.sin(i / 9 * Math.PI);
      const irregularity = Math.sin(i * 9.71 + variant * 4.83);
      lobes.push([x, .53 - rise * .14 + irregularity * .07,
        .114 + rise * .045, .18 + rise * .13 + irregularity * .04]);
    }
    const clamp = n => Math.max(0, Math.min(1,n));
    const noise = (x,y) => {
      const h = Math.sin(x * 127.1 + y * 311.7 + variant * 61.37) * 43758.5453;
      return h - Math.floor(h);
    };
    function smoothNoise(x,y) {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const u = fx * fx * (3 - 2*fx), v = fy * fy * (3 - 2*fy);
      const a = noise(ix,iy), b = noise(ix,iy+1);
      return (a + (noise(ix+1,iy)-a)*u)*(1-v) + (b + (noise(ix+1,iy+1)-b)*u)*v;
    }
    for (let j = 0; j < canvas.height; j++) {
      for (let i = 0; i < canvas.width; i++) {
        const x = i / (canvas.width-1), y = j / (canvas.height-1);
        let shape = 0;
        for (const [cx,cy,rx,ry] of lobes) {
          const d = ((x-cx)/rx)**2 + ((y-cy)/ry)**2;
          shape = Math.max(shape, Math.exp(-d*1.45));
        }
        const broad = smoothNoise(x*13,y*8), fine = smoothNoise(x*45,y*29);
        const density = clamp((shape * (.66 + broad*.4 + fine*.11) - .13) * 1.65);
        const edge = clamp(Math.min(x,1-x,y,1-y)*16);
        const light = clamp(1.1 - y*.91 + (broad-.5)*.48 + (fine-.5)*.12);
        const k = (j*canvas.width+i)*4;
        pixels.data.set([143+105*light,159+92*light,172+82*light,
          density*density*(3-2*density)*edge*225], k);
      }
    }
    ctx.putImageData(pixels,0,0);
    const texture = new T.Texture(canvas);
    texture.minFilter = T.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }

  function effectObjects() {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(rainCapacity * 12), 3));
    const dropProfile = new Float32Array(rainCapacity * 4);
    for (let i = 0; i < rainCapacity; i++) {
      // A short bright tip followed by a longer, fading trail.
      dropProfile.set([.78, 1, 1, .035], i * 4);
    }
    geometry.setAttribute('dropProfile', new T.Float32BufferAttribute(dropProfile, 1));
    geometry.setAttribute('dropAlpha', new T.Float32BufferAttribute(new Float32Array(rainCapacity * 4), 1));
    rain = new T.LineSegments(geometry, new T.ShaderMaterial({
      uniforms: { opacity: { value: .44 } },
      transparent: true, depthWrite: false,
      vertexShader: [
        'attribute float dropProfile, dropAlpha; varying float streakAlpha;',
        'void main(){ streakAlpha=dropProfile*dropAlpha;',
        'gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }'
      ].join('\n'),
      fragmentShader: [
        'uniform float opacity; varying float streakAlpha;',
        'void main(){ gl_FragColor=vec4(.78,.94,1.,opacity*streakAlpha); }'
      ].join('\n')
    }));
    const cloudTextures = Array.from({ length: 5 }, (_, variant) => makeCloudTexture(variant));
    for (let i = 0; i < 90; i++) {
      const sprite = new T.Sprite(new T.SpriteMaterial({
        map: cloudTextures[i % cloudTextures.length], transparent: true, depthWrite: false, fog: false
      }));
      sprite.renderOrder = 6;
      clouds.add(sprite);
    }
    rain.frustumCulled = false;
    rain.renderOrder = 7;
    hydroGroup.add(rain);
    const Ring = T.RingBufferGeometry || T.RingGeometry;
    wave = new T.Mesh(new Ring(.13, .16, 48), new T.MeshBasicMaterial({
      color: '#83e8ed', transparent: true, depthWrite: false, side: T.DoubleSide,
    }));
    wave.rotation.x = -Math.PI / 2;
    wave.position.y = .006;
    wave.renderOrder = 7;
    hydroGroup.add(wave);
    const Sphere = T.SphereBufferGeometry || T.SphereGeometry;
    tracer = new T.Mesh(new Sphere(1, 18, 12), new T.MeshBasicMaterial({
      color: '#e7ffff', fog: false
    }));
    tracer.renderOrder = 8;
    hydroGroup.add(tracer);
  }

  function updateRain(now, synchronized = true) {
    const rainStrength = synchronized ? Math.min(1,Math.sqrt(Math.max(0,...(localMeteo?.rain || []))/3)) :
      1 - Math.min(1, Math.max(0, (playhead - .17) / .29));
    const cloudStrength = synchronized ? Math.max(0,...(localMeteo?.cloud || []))/100 :
      1 - Math.min(1, Math.max(0, (playhead - .25) / .31));
    rain.visible = rainStrength > 0;
    clouds.visible = cloudStrength > 0;
    const time = (reducedMotion.matches ? 0 : now) / 1000;
    cloudBanks.forEach(({ sprite, x, z, floor, height, phase, size, weights }, i) => {
      const drift = (reducedMotion.matches ? 0 : Math.sin((time - cloudStart) * .047)) * .26;
      const sway = reducedMotion.matches ? 0 : .055 * Math.sin((time - cloudStart) * .065 + phase);
      const coverage=synchronized && localMeteo ? localValue(weights,localMeteo.cloud)/100 : cloudStrength;
      const cycle=reducedMotion.matches ? .5 : (((time-cloudStart)*.021+phase/6.283)%1+1)%1;
      const east=synchronized && localMeteo ? (cycle-.5)*localValue(weights,localMeteo.east)*.038 : drift;
      const south=synchronized && localMeteo ? (cycle-.5)*localValue(weights,localMeteo.south)*.038 : -drift*.4;
      const densityRank=((i*17)%47)/47;
      sprite.visible=coverage>.015 && (!synchronized || densityRank<coverage*.90+.07);
      sprite.position.set(x+east, floor*exaggeration+height+sway, z+south);
      const extent=size*(synchronized ? .68+.38*coverage : 1);
      sprite.scale.set(extent,extent*.59,1);
      const edgeFade=synchronized ? Math.min(1,cycle*8,(1-cycle)*8) : 1;
      sprite.material.opacity=coverage*(.65+i%4*.06)*edgeFade;
    });
    if (!rain.visible) return;
    rain.material.uniforms.opacity.value = .44 * (synchronized ? 1 : rainStrength);
    const attr = rain.geometry.attributes.position;
    const alpha = rain.geometry.attributes.dropAlpha;
    const gust = .12 + .065 * Math.sin(time * .69);
    drops.forEach(({ x, z, floor, offset, rate, tail, brightness, drift, weights, density }, i) => {
      const intensity=synchronized && localMeteo ? Math.min(1,Math.sqrt(localValue(weights,localMeteo.rain)/3)) : 1;
      const pace=synchronized ? .56+.44*intensity : 1;
      const h = ((offset - time * rate * .78*pace) % 1 + 1) % 1;
      const windX = (synchronized && localMeteo ? -localValue(weights,localMeteo.east)*.011 : gust) + drift;
      const windZ = (synchronized && localMeteo ? -localValue(weights,localMeteo.south)*.011 : -.08) + drift*.4;
      const px = x + windX * h, pz = z + windZ * h;
      const py = floor * exaggeration + 1.48 * h + .016;
      const tailX = windX * tail / 1.48, tailZ = windZ * tail / 1.48;
      const tipX = px + tailX * .24, tipY = py + tail * .24, tipZ = pz + tailZ * .24;
      const index = i * 4;
      attr.setXYZ(index, px, py, pz);
      attr.setXYZ(index+1, tipX, tipY, tipZ);
      attr.setXYZ(index+2, tipX, tipY, tipZ);
      attr.setXYZ(index+3, px + tailX, py + tail, pz + tailZ);
      const densityFade=synchronized ? Math.min(1,Math.max(0,(intensity-density*.88)*8)) : 1;
      const fade = brightness*intensity*densityFade*Math.min(1,h*16,(1-h)*12);
      for (let vertex = 0; vertex < 4; vertex++) alpha.setX(index+vertex, fade);
    });
    attr.needsUpdate = true;
    alpha.needsUpdate = true;
  }

  function seedWeather() {
    // Sample the selected basin's runoff field in raster order for even spatial coverage.
    const cells = runoffCells, total = Math.max(1,cells.n);
    const count = Math.min(rainCapacity, Math.round(520 + Math.sqrt(total) * 11));
    const location = fraction => {
      const i = Math.min(total-1,Math.floor(fraction*total));
      return cells.n ? [(-HX+(cells.col[i]+.5)*30)/1000,(-HZ+(cells.row[i]+.5)*30)/1000] : [route.source[0]/1000,route.source[1]/1000];
    };
    let seed = 2027;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    drops = Array.from({ length: count }, (_, i) => {
      const [cellX,cellZ] = location((i+random())/count);
      const x = cellX + (random()-.5)*.028, z = cellZ + (random()-.5)*.028;
      const size = random() ** 1.45;
      return { x, z, weights:meteoWeights(x,z), density:random(), floor: Math.max(0,ground(x,z)), offset: random(),
        rate: .55 + size * .49, tail: .043 + size * .135,
        brightness: .52 + size * .48, drift: (random()-.5)*.11 };
    });
    rain.geometry.setDrawRange(0,count*4);
    const bankCount = Math.min(clouds.children.length, Math.round(16 + Math.sqrt(total) * .27));
    cloudStart = performance.now()/1000;
    cloudBanks = clouds.children.slice(0,bankCount).map((sprite,i) => {
      const [x,z] = location((i+.5)/bankCount);
      return { sprite, x, z, weights:meteoWeights(x,z), floor: Math.max(0,ground(x,z)),
        phase: i * 2.399963, height: 1.53 + (i % 5) * .11, size: 1.15 + (i % 7) * .11 };
    });
    clouds.children.forEach((sprite,i) => { sprite.visible = i < bankCount; });
  }

  const runoffStart = .06;
  const directionGrid = [[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1]];
  const glyph = [-7,-1.5,-7,1.5,2,-1.5, 2,-1.5,-7,1.5,2,1.5, 1,-4.6,10,0,1,4.6];
  const arrowField = new T.Group();
  scene.add(arrowField);
  const fieldExaggeration = { value: exaggeration }, fieldOpacity = { value: 1 }, alzaFlechas = { value: 0 };
  const runoffMeshes = new Map();
  const sheetRoughness=.15, cellSideMeters=30;
  const surfaceSpeedMin={value:0}, surfaceSpeedMax={value:0};
  const speedNumber=new Intl.NumberFormat('es-EC',{maximumFractionDigits:3});
  let runoffCells = {n:0}, lastSurfaceInput;
  let shownMesh = null;

  // Con zoom alto solo se generan las flechas próximas a la vista (la Cuenca 02 de Isabela tiene 261 000 celdas).
  const fieldReach = { 1: 3.4, 2: 6.5, 3: 10 };
  function buildField(stride) {
    const pos=[], form=[], orient=[], state=[];
    const meshCells=[], {n,row,col,dir,slope,speed}=runoffCells;
    const reach=fieldReach[stride], fieldX=controls.target.x, fieldZ=controls.target.z;
    for (let i=0;i<n;i++) {
      const r=row[i], c=col[i];
      if (r % stride || c % stride) continue;
      const x = (-HX+(c+.5)*30)/1000, z = (-HZ+(r+.5)*30)/1000;
      if (reach && Math.hypot(x-fieldX,z-fieldZ) > reach) continue;
      meshCells.push(i);
      const [dr,dc]=directionGrid[dir[i]];
      const d=Math.hypot(dc,dr), tx=dc/d, tz=dr/d;
      const h=ground(x,z);
      for (let j=0;j<glyph.length;j+=2) {
        pos.push(x,h,z);
        form.push(glyph[j],glyph[j+1]);
        orient.push(tx,tz,-slope[i]);
        state.push(speed[i],((r*32+c*11)%23)/23);
      }
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geo.setAttribute('form',new T.Float32BufferAttribute(form,2));
    geo.setAttribute('orient',new T.Float32BufferAttribute(orient,3));
    geo.setAttribute('state',new T.Float32BufferAttribute(state,2));
    const material=new T.ShaderMaterial({
      uniforms:{ clock:liveClock, alza:alzaFlechas, exaggeration:fieldExaggeration, opacity:fieldOpacity, speedMin:surfaceSpeedMin, speedMax:surfaceSpeedMax, stride:{value:stride}, localRunoff, useMeteoPattern, sitios:sitiosUniform },
      transparent:true,depthWrite:false,side:T.DoubleSide,
      vertexShader:[
        'attribute vec2 form,state;attribute vec3 orient;uniform float clock,stride,exaggeration,alza;',
        'varying float speed,fade;',
        'uniform vec3 localRunoff;uniform float useMeteoPattern;',
        meteoShader,
        'void main(){float moisture=mix(1.,dot(meteoWeights(position.xz),localRunoff),useMeteoPattern);',
        // Project metres along the slope onto the horizontal plane before exaggerating height.
        'float horizontalSpeed=state.x*inversesqrt(1.+orient.z*orient.z);',
        'float travel=14.*min(stride,2.);float q=fract(clock*horizontalSpeed/travel+state.y);',
        'float rank=fract(sin(dot(position.xz,vec2(241.9,917.7)))*3741.9);',
        'float density=mix(1.,smoothstep(rank*.87,rank*.87+.13,moisture),useMeteoPattern);',
        'float factor=pow(stride,.72);',
        'float a=(form.x*factor+(q-.5)*travel)*.001;',
        'float b=form.y*factor*.001;',
        'vec3 p=position; p.xz+=orient.xy*a+vec2(-orient.y,orient.x)*b;',
        'p.y=(p.y+orient.z*a)*exaggeration+.0042+alza;',
        'speed=state.x;fade=(.53+.45*sin(q*3.14159))*density*moisture;',
        'gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}'
      ].join('\n'),
      fragmentShader:[
        'uniform float opacity,speedMin,speedMax;varying float speed,fade;',
        'void main(){',
        '  if(speed<=0.)discard;',
        '  float t=speedMax>speedMin ? clamp((speed-speedMin)/(speedMax-speedMin),0.,1.) : .5;',
        '  vec3 middle=vec3(0.,.588,.541);',
        '  vec3 color=t<.5?mix(vec3(.098,.329,.745),middle,t*2.):mix(middle,vec3(.941,.549,.125),t*2.-1.);',
        'gl_FragColor=vec4(color,fade*opacity);}'
      ].join('\n')
    });
    const mesh=new T.Mesh(geo,material);
    mesh.frustumCulled=false;
    mesh.renderOrder=5.65;
    mesh.userData.cells=meshCells;
    mesh.userData.area=reach ? [fieldX,fieldZ,reach] : null;
    arrowField.add(mesh);
    runoffMeshes.set(stride,mesh);
    return mesh;
  }

  // ---------------------------------------------------------------- agua sobre el terreno (celdas de 10 m)
  const COLORES_AGUA=[[.05,[150,222,247]],[.15,[104,196,242]],[.3,[58,156,232]],[.6,[36,104,208]],[1.2,[48,56,164]],[2.4,[84,30,120]]];
  const COLOR_CHARCA=[64,214,188];
  const paletaAgua=Array.from({length:256},(_,i)=>{ // calado en pasos de 1,2 cm
    const d=i*.012, k=Math.max(1,COLORES_AGUA.findIndex(([v])=>v>d)<0 ? COLORES_AGUA.length-1 : COLORES_AGUA.findIndex(([v])=>v>d)), [a,ca]=COLORES_AGUA[k-1], [b,cb]=COLORES_AGUA[k], t=Math.max(0,Math.min(1,(d-a)/(b-a)));
    return ca.map((v,j)=>Math.round(v+(cb[j]-v)*t)).concat(Math.round(255*Math.min(.92,.62+.3*Math.min(1,d/.6))));
  });
  let agua=null, resumenAgua=null;
  function buildFloodMesh() {
    if (agua) { hydroGroup.remove(agua.mesh); const llano=REAL?.clasico?.(agua.mesh) || agua.mesh.material; agua.mesh.geometry.dispose(); llano.map?.dispose(); llano.dispose(); agua=null; }
    const g=route.malla(), paso=Math.ceil(Math.max(g.W,g.H)/2048), ancho=Math.ceil(g.W/paso), alto=Math.ceil(g.H/paso), lienzo=document.createElement('canvas');
    lienzo.width=ancho; lienzo.height=alto;
    const pixel=celda=>Math.floor(Math.floor(celda/g.W)/paso)*ancho+Math.floor(celda%g.W/paso);
    const mapa=new T.CanvasTexture(lienzo);
    mapa.generateMipmaps=false; mapa.minFilter=mapa.magFilter=T.LinearFilter;
    const mesh=manto(g.x0,g.z0,g.x0+ancho*paso*g.cel,g.z0+alto*paso*g.cel,mapa,.0026,{alphaTest:.02});
    mesh.renderOrder=4.8;
    hydroGroup.add(mesh);
    const ctx=lienzo.getContext('2d');
    agua={g,lienzo,ctx,datos:ctx.createImageData(ancho,alto),mapa,mesh,llano:Int32Array.from(g.celda,pixel),charco:Int32Array.from(g.charca,pixel),hay:[false,false],calado:new Float32Array(ancho*alto),ancho,alto,paso};
    REAL?.adoptaAgua(agua);
  }
  // Pinta el calado del momento elegido y cuenta hectáreas, predios y vías con agua
  function calcularAgua(cuenca,e,charcas) {
    const g=cuenca.malla(), predios=new Map(), ha=g.cel*g.cel/1e4;
    let hectareas=0, vias=0, maximo=0;
    for (let i=0;i<g.celda.length;i++) {
      const d=e[g.tramo[i]]-g.fh[i]*.02;
      if (d<=.05) continue;
      hectareas+=ha; if (d>maximo) maximo=d;
      const p=g.fp[i]&32767;
      if (p) { const x=predios.get(p) || [0,0]; x[0]+=ha; if (d>x[1]) x[1]=d; predios.set(p,x); }
      if (g.fp[i]>>15) vias+=g.cel;
    }
    let encharcado=0;
    if (charcas) for (let i=0;i<g.charca.length;i++) if (g.ph[i]*.05-charcas[g.cual[i]]>.05) encharcado+=ha;
    return {hectareas,vias,predios,maximo,encharcado};
  }
  function pintarAgua() {
    resumenAgua=null;
    if (!agua || !route) return;
    const {g,datos,calado,llano,charco}=agua, fila=weatherSeries[weatherIndex], px=datos.data, M=INUN?.envolvente();
    calado.fill(0); px.fill(0);
    const enCharcas=[];
    agua.hay=[false,false];
    if (estadoRio && fila?.points) {
      const falta=fila.charcas ? route.charcas(fila.charcas) : null, {e}=estadoRio, eD=M?M.e:e, fD=M?M.falta:falta;
      if (fD) for (let i=0;i<charco.length;i++) {
        const d=g.ph[i]*.05-fD[g.cual[i]], k=charco[i];
        if (d<=.05) continue;
        enCharcas.push([k,d]); px.set(COLOR_CHARCA,k*4); px[k*4+3]=Math.round(255*Math.min(.85,.45+.4*d)); agua.hay[1]=true;
      }
      for (let i=0;i<llano.length;i++) {
        const d=eD[g.tramo[i]]-g.fh[i]*.02, k=llano[i];
        if (d<=.05 || d<=calado[k]) continue;
        calado[k]=d; px.set(paletaAgua[Math.min(255,Math.floor(d/.012))],k*4); agua.hay[0]=true;
      }
      resumenAgua=calcularAgua(route,e,falta);
    }
    agua.ctx.putImageData(datos,0,0);
    agua.mapa.needsUpdate=true;
    REAL?.hondo(agua,enCharcas);
    marcarCruces();
    INUN?.hora();
  }

  // ---------------------------------------------------------------- estado de los cruces
  const ESTADOS=['Seco','Con agua','Precaución','No cruzar','Desborde'], COLOR_ESTADO=['#8fa7ae','#7fd4ea','#ffdb66','#ff9a57','#ff5f6d'];
  const cruceGroup=new T.Group();
  hydroGroup.add(cruceGroup);
  const texturasCruce=COLOR_ESTADO.map((color,k)=>{
    const c=document.createElement('canvas');
    c.width=c.height=64;
    const x=c.getContext('2d');
    x.beginPath(); x.arc(32,32,21,0,7); x.fillStyle='#07212bdd'; x.fill();
    x.lineWidth=k>2?11:8; x.strokeStyle=color; x.stroke();
    if (k>2) { x.beginPath(); x.moveTo(23,23); x.lineTo(41,41); x.moveTo(41,23); x.lineTo(23,41); x.lineWidth=6; x.stroke(); }
    else { x.beginPath(); x.arc(32,32,6,0,7); x.fillStyle=color; x.fill(); }
    return new T.CanvasTexture(c);
  });
  let estadoCruces=[];
  function buildCruces() {
    while (cruceGroup.children.length) { const s=cruceGroup.children[0]; cruceGroup.remove(s); s.material.dispose(); }
    route.cruces.forEach((c,i)=>{
      const s=new T.Sprite(new T.SpriteMaterial({map:texturasCruce[0],transparent:true,depthTest:false,fog:false}));
      s.renderOrder=8.2; s.userData={i,x:c.x/1000,z:c.z/1000};
      cruceGroup.add(s);
    });
  }
  function marcarCruces() {
    estadoCruces=route.cruces.map(c=>estadoRio ? NUCLEO.cruce(c,estadoRio.q[c.t]*c.a/route.t.A[c.t],route,par) : null);
    cruceGroup.children.forEach((s,i)=>{ const k=estadoCruces[i]?.k ?? 0; s.material.map=texturasCruce[k]; s.renderOrder=8.2+k*.01; });
  }
  function ubicarCruces(scale) {
    const f=2*Math.tan(camera.fov*Math.PI/360)/innerHeight;
    for (const s of cruceGroup.children) {
      const {i,x,z}=s.userData, k=estadoCruces[i]?.k ?? 0;
      s.position.set(x,landHeight(x,z)+.012,z);
      const lado=camera.position.distanceTo(s.position)*f*(k>2?23:k?19:15);
      s.scale.set(lado,lado,1);
      s.visible=scale<420000 && $('crucesToggle').checked;
    }
  }

  function reloadRunoff() {
    for (const mesh of runoffMeshes.values()) {
      arrowField.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    runoffMeshes.clear();
    shownMesh=null;
    const g=route.malla(), n=g.ladera.length, W=g.W30;
    const c={n,row:new Uint16Array(n),col:new Uint16Array(n),dir:g.cd,slope:new Float32Array(n),factor:new Float32Array(n),w:new Float32Array(3*n),speed:new Float32Array(n)};
    const alto=n ? Math.floor(g.ladera[n-1]/W)+1 : 1, donde=new Int32Array(W*alto).fill(-1), baja=new Int32Array(n).fill(-1), entra=new Uint8Array(n);
    for (let i=0;i<n;i++) {
      const f=Math.floor(g.ladera[i]/W), k=g.ladera[i]%W;
      c.row[i]=g.fila30+f; c.col[i]=g.col30+k; donde[g.ladera[i]]=i;
      c.slope[i]=(g.cs[i]/255)**2*1.5;
      // v=(sqrt(S)/n)^(3/5) * (Q/ancho)^(2/5); 1 mm/h = 1/3600000 m/s.
      c.factor[i]=(Math.sqrt(c.slope[i])/sheetRoughness)**.6*(cellSideMeters/3600000)**.4;
      const w=meteoWeights((-HX+(c.col[i]+.5)*30)/1000,(-HZ+(c.row[i]+.5)*30)/1000);
      c.w[3*i]=w[0]; c.w[3*i+1]=w[1]; c.w[3*i+2]=w[2];
    }
    for (let i=0;i<n;i++) {
      const f=Math.floor(g.ladera[i]/W)+directionGrid[g.cd[i]][0], k=g.ladera[i]%W+directionGrid[g.cd[i]][1];
      if (f<0 || k<0 || f>=alto || k>=W) continue;
      const j=donde[f*W+k];
      if (j>=0) { baja[i]=j; entra[j]++; }
    }
    // Acumula aguas abajo los pesos de lluvia de cada celda en orden de drenaje.
    const cola=new Int32Array(n);
    let fin=0;
    for (let i=0;i<n;i++) if (!entra[i]) cola[fin++]=i;
    for (let k=0;k<fin;k++) {
      const i=cola[k], j=baja[i];
      if (j<0) continue;
      c.w[3*j]+=c.w[3*i]; c.w[3*j+1]+=c.w[3*i+1]; c.w[3*j+2]+=c.w[3*i+2];
      if (--entra[j]===0) cola[fin++]=j;
    }
    runoffCells=c;
    lastSurfaceInput=undefined;
  }

  function slopeFocus() {
    const p=route.runoff[0]?.coords;
    if (!p || !p.length) return route.source;
    return p[Math.floor(p.length/2)];
  }

  function updateSurfaceSpeeds(){
    const points=loadedWeatherQuery===consulta() ? liveWeather : null;
    if(points===lastSurfaceInput)return;
    lastSurfaceInput=points;
    const rates=points?.map(p=>p.weather.effectiveRain);
    const valid=rates?.every(Number.isFinite), {n,factor,w,speed}=runoffCells;
    // Use the full basin, independently of the zoom-dependent arrow spacing.
    let minimum=Infinity,maximum=0;
    for(let i=0;i<n;i++){
      const s=valid ? factor[i]*Math.max(0,w[3*i]*rates[0]+w[3*i+1]*rates[1]+w[3*i+2]*rates[2])**.4 : 0;
      speed[i]=s;
      if(s<=0)continue;
      if(s<minimum)minimum=s;
      if(s>maximum)maximum=s;
    }
    if(maximum===0)minimum=0;
    surfaceSpeedMin.value=minimum;
    surfaceSpeedMax.value=maximum;
    for(const mesh of runoffMeshes.values()){
      const state=mesh.geometry.attributes.state, vertices=glyph.length/2;
      mesh.userData.cells.forEach((cell,i)=>{
        for(let j=0;j<vertices;j++)state.setX(i*vertices+j,speed[cell]);
      });
      state.needsUpdate=true;
    }
    const title='Velocidad superficial estimada (m/s)';
    const note=!valid ? 'Sin datos para el intervalo' : maximum===0 ? '0 m/s · Sin escurrimiento estimado' :
      'Pendiente del '+cfg.dem+' y lluvia efectiva';
    $('runoffCaption').textContent=title+' · '+note;
    const low=speedNumber.format(minimum),high=speedNumber.format(maximum);
    const uniform=minimum===maximum;
    $('runoffTicks').hidden=maximum===0;
    $('runoffTicks').style.setProperty('--runoff-gradient',uniform ? '#00968a' : '');
    $('runoffMin').textContent=uniform ? '' : low;
    $('runoffMid').textContent=speedNumber.format((minimum+maximum)/2);
    $('runoffMax').textContent=uniform ? '' : high;
    simulationRows[4].firstElementChild.style.setProperty('--symbol',uniform ? '#00968a' : 'var(--runoff-gradient)');
    simulationRows[4].lastChild.textContent=title+' · '+(uniform ? low : low+'\u2013'+high);
  }

  function renderRunoff(scale) {
    updateSurfaceSpeeds();
    arrowField.visible=$('runoffToggle').checked && surfaceSpeedMax.value>0;
    if (!arrowField.visible) return;
    const metersPerPixel=scale*.0254/96;
    const stride=[1,2,3,4,5,7,9,12,16,22].find(step=>30*step/metersPerPixel>=17) || 22;
    const old=runoffMeshes.get(stride), area=old?.userData.area;
    if (area && Math.hypot(controls.target.x-area[0],controls.target.z-area[1])>area[2]*.4) {
      arrowField.remove(old);
      old.geometry.dispose();
      old.material.dispose();
      runoffMeshes.delete(stride);
      if (shownMesh===old) shownMesh=null;
    }
    const mesh=runoffMeshes.get(stride) || buildField(stride);
    if (shownMesh!==mesh) {
      if (shownMesh) shownMesh.visible=false;
      shownMesh=mesh;
      mesh.visible=true;
    }
    fieldExaggeration.value=exaggeration;
    fieldOpacity.value=playhead>=runoffStart && playhead<prelude ? 1 : .73;
  }

  // ---------------------------------------------------------------- satélite sobre el mapa
  const satelite=(()=>{
    const grupo=new T.Group();
    scene.add(grupo);
    let cima=0;
    for (const v of elevation) if (v>cima) cima=v;
    cima/=10000;
    const [lo0,la0,lo1,la1]=CLIMA.CAJA, aX=lon=>(lon-cfg.geo.lon)*cfg.geo.mx/1000, aZ=lat=>(cfg.geo.lat-lat)*cfg.geo.my/1000;
    function capa(w,h,orden) {
      const lienzo=document.createElement('canvas');
      lienzo.width=w; lienzo.height=h;
      const mapa=new T.CanvasTexture(lienzo);
      mapa.generateMipmaps=false; mapa.minFilter=mapa.magFilter=T.LinearFilter;
      const x0=aX(lo0), x1=aX(lo1), z0=aZ(la1), z1=aZ(la0), geo=new (T.PlaneBufferGeometry || T.PlaneGeometry)(x1-x0,z1-z0);
      geo.rotateX(-Math.PI/2);
      geo.translate((x0+x1)/2,0,(z0+z1)/2);
      const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({map:mapa,transparent:true,depthWrite:false,fog:false,side:T.DoubleSide}));
      mesh.renderOrder=orden; mesh.visible=false; mesh.frustumCulled=false;
      grupo.add(mesh);
      return {lienzo,ctx:lienzo.getContext('2d'),mapa,mesh,hay:false};
    }
    const nubes=capa(340,300,6.5), lluvia=capa(272,240,6.4);
    const RAMPA=[[.1,[70,170,120]],[1,[90,205,110]],[3,[240,225,90]],[8,[245,150,60]],[20,[225,70,70]],[45,[160,50,140]]];
    const color=v=>{ let k=1; while (k<RAMPA.length-1 && RAMPA[k][0]<v) k++; const [a,ca]=RAMPA[k-1],[b,cb]=RAMPA[k], t=Math.max(0,Math.min(1,Math.log(v/a)/Math.log(b/a))); return ca.map((x,i)=>Math.round(x+(cb[i]-x)*t)); };
    let espera, turno=0;
    function nota(texto) { $('fNubesNota').textContent=texto; }
    async function pintarNubes(reading) {
      const mio=++turno;
      if (!$('nubesToggle').checked) { nubes.hay=false; nota(''); return; }
      if (!reading || reading.phase!=='Actual' && reading.phase!=='Anterior' || reading.total!==1) { nubes.hay=false; nota('Las nubes solo se muestran en horas ya pasadas.'); return; }
      nota('Buscando la imagen\u2026');
      const d=await CLIMA.nubesGOES(reading.phase==='Actual' ? Date.now()/1000 : reading.stamp);
      if (mio!==turno) return;
      if (!d) { nubes.hay=false; nota('No hay imagen de GOES-19 para esa hora.'); return; }
      const im=nubes.ctx.createImageData(d.w,d.h);
      for (let i=0;i<d.v.length;i++) {
        const t=d.v[i], a=Number.isFinite(t)?Math.max(0,Math.min(1,(10-t)/75)):0, g=222+Math.round(33*a);
        im.data.set([g-6,g,Math.min(255,g+5),Math.round(215*a**.8)],i*4);
      }
      nubes.ctx.putImageData(im,0,0); nubes.mapa.needsUpdate=true; nubes.hay=true;
      nota('Imagen de '+weatherFormatter.format(d.t*1000)+' Más blanco: nube más alta y fría.');
    }
    function pintarLluvia(reading) {
      lluvia.hay=false;
      let hora=reading?.stamp;
      // IMERG se publica unas 5 h después: para la hora actual se usa la última imagen
      if (reading?.phase==='Actual') for (let k=0;k<14 && !CLIMA.imerg.has(hora);k++) hora-=3600;
      const m=$('imergToggle').checked && reading && reading.total===1 ? CLIMA.imerg.get(hora) : null;
      $('fImergNota').textContent=!$('imergToggle').checked ? '' : m ? 'Imagen de '+weatherFormatter.format(hora*1000)+(m.celdas.some(v=>v>=.1) ? '' : ' Sin lluvia detectada.') : 'No hay imagen de IMERG para esa hora.';
      if (!m) return;
      const c=document.createElement('canvas');
      c.width=34; c.height=30;
      const x=c.getContext('2d'), im=x.createImageData(34,30);
      m.celdas.forEach((v,i)=>{ if (v>=.1) im.data.set([...color(v),Math.round(150+80*Math.min(1,v/10))],i*4); });
      x.putImageData(im,0,0);
      lluvia.ctx.clearRect(0,0,272,240); lluvia.ctx.imageSmoothingEnabled=true; lluvia.ctx.drawImage(c,0,0,272,240);
      lluvia.mapa.needsUpdate=true; lluvia.hay=true;
    }
    function hora(reading) {
      clearTimeout(espera);
      pintarLluvia(reading);
      espera=setTimeout(()=>pintarNubes(reading),260);
    }
    function cuadro(scale,oculto) {
      const f=Math.max(0,Math.min(1,(scale-45000)/110000));
      for (const [c,alto] of [[nubes,1.5],[lluvia,1.1]]) {
        c.mesh.visible=!oculto && c.hay && f>.02;
        c.mesh.position.y=cima*exaggeration+alto;
        c.mesh.material.opacity=f*(c===nubes?.92:.8);
      }
      return nubes.mesh.visible;
    }
    for (const id of ['nubesToggle','imergToggle']) $(id).addEventListener('change',()=>hora(weatherSeries[weatherIndex]));
    return {hora,cuadro,aX,aZ,visibles:()=>[nubes.mesh.visible,lluvia.mesh.visible]};
  })();

  // ---------------------------------------------------------------- estaciones y panel de datos
  const panelFuentes=(()=>{
    const uno=new Intl.NumberFormat('es-EC',{maximumFractionDigits:1}), propias=()=>CLIMA.red.filter(e=>e.isla===cfg.clave), todas=()=>[...CLIMA.red].sort((a,b)=>(b.isla===cfg.clave)-(a.isla===cfg.clave) || (b.dato||0)-(a.dato||0));
    const pines=$('pines'), nodos=new Map(), punto=new T.Vector3();
    let elegida=null, abierto=false;
    const local=e=>[satelite.aX(e.lon),satelite.aZ(e.lat)];
    function lluvia(e,horas) {
      if (!e.horas?.size) return null;
      let fin=CLIMA.ahoraHora(),s=0,n=0;
      for (let k=0;k<3 && !Number.isFinite(e.horas.get(fin));k++) fin-=3600; // última hora completa
      for (let k=0;k<horas;k++) { const v=e.horas.get(fin-k*3600); if (Number.isFinite(v)) { s+=v; n++; } }
      return n>=horas*.7 ? s : null;
    }
    const viva=e=>e.dato && Date.now()/1000-e.dato<3*3600, fecha=t=>new Date((t-21600)*1000).toISOString().slice(0,10).split('-').reverse().join('/');
    const cuando=t=>!t ? 'sin datos' : (d=>d<90?'hace '+Math.max(1,Math.round(d))+' min':d<2880?'hace '+Math.round(d/60)+' h':d<86400?'hace '+Math.round(d/1440)+' días':'hasta '+fecha(t).slice(3))((Date.now()/1000-t)/60);
    function resumen(e) {
      if (e.red==='METAR') return e.temp===null||e.temp===undefined ? 'sin dato' : uno.format(e.temp)+' °C · '+e.texto;
      const h=lluvia(e,24), hoy=Math.floor((Date.now()/1000-21600)/86400)*86400;
      if (h!==null) return uno.format(h)+' mm en 24 h';
      for (let d=hoy;d>hoy-86400*4000;d-=86400) { const v=CLIMA.totalDia(e,d); if (v!==null) return hoy-d>45*86400 ? 'sin datos desde '+fecha(d+43200) : uno.format(v)+' mm el '+fecha(d+43200); }
      return 'sin datos';
    }
    const regla=document.createElement('canvas').getContext('2d'), ancho=(texto,peso)=>{ regla.font=peso+' 11px '+CSS_FONT; return regla.measureText(texto).width; };
    function dibujarPines() {
      const ids=new Set();
      for (const e of propias()) {
        ids.add(e.id);
        let b=nodos.get(e.id);
        if (!b) {
          b=document.createElement('button');
          b.className='pin'; b.type='button';
          b.innerHTML='<i></i><b></b><span></span>';
          b.addEventListener('click',()=>{ elegida=e.id; openToolPanel('fuentesPanel'); detalle(); });
          pines.append(b); nodos.set(e.id,b);
        }
        b.dataset.viva=viva(e); b.dataset.red=e.red;
        b.children[1].textContent=e.nombre; b.children[2].textContent=resumen(e);
        b.title=e.nombre+' · '+e.alt+' m · '+e.red+' · '+cuando(e.dato);
        b.ancho={corto:40+ancho(e.nombre,650),largo:40+Math.max(ancho(e.nombre,650),ancho(b.children[2].textContent,400))};
      }
      for (const [id,b] of nodos) if (!ids.has(id)) { b.remove(); nodos.delete(id); }
    }
    // Los rótulos que chocan con un panel o con otra estación se reducen a su punto
    let zonas=[], zonasEn=0;
    function ubicar(oculto,scale) {
      const ver=!oculto && $('estacionesToggle').checked && scale<900000;
      pines.hidden=!ver;
      if (!ver) return;
      if (performance.now()-zonasEn>400) {
        zonasEn=performance.now();
        zonas=['mast','weatherIcons','tools','timelineBar','nav','satNotice',...toolPanels.map(([,id])=>id)].map(id=>$(id)).filter(e=>e && !e.hidden).map(e=>e.getBoundingClientRect()).filter(r=>r.width>0);
      }
      const puestas=[...zonas];
      for (const e of propias().sort((a,b)=>viva(b)-viva(a) || (b.dato||0)-(a.dato||0))) {
        const b=nodos.get(e.id);
        if (!b) continue;
        const [x,z]=local(e);
        punto.set(x,landHeight(x,z)+.02,z).project(camera);
        const fuera=punto.z>1 || Math.abs(punto.x)>1.02 || Math.abs(punto.y)>1.02;
        b.style.visibility=fuera?'hidden':'visible';
        const corto=scale>160000, x0=Math.round((punto.x+1)*innerWidth/2), y0=Math.round((1-punto.y)*innerHeight/2);
        b.classList.toggle('corto',corto);
        if (fuera) continue;
        const ancho=corto ? b.ancho.corto : b.ancho.largo, caja={left:x0-12,right:x0+ancho-11,top:y0-(corto?25:36),bottom:y0};
        const choca=puestas.some(r=>caja.left<r.right+4 && caja.right>r.left-4 && caja.top<r.bottom+3 && caja.bottom>r.top-3);
        b.classList.toggle('punto',choca);
        if (!choca) puestas.push(caja);
        b.style.transform='translate('+x0+'px,'+y0+'px)';
      }
    }
    function lista() {
      $('fLista').innerHTML=Object.values(CLIMA.fuentes).map(f=>'<li data-estado="'+f.estado+'"><i></i><div><b>'+f.nombre+'</b><span>'+f.uso+'</span></div><em>'+
        (f.estado==='espera' ? (f.nota || 'consultando\u2026') : f.estado==='falla' ? (f.nota || 'sin conexión') : (f.dato ? cuando(f.dato) : 'conectado')+(f.nota?'<br>'+f.nota:''))+'</em></li>').join('');
    }
    function estaciones() {
      $('fEstaciones').innerHTML='<table><thead><tr><th>Estación</th><th>1 h</th><th>24 h</th><th>Temp.</th><th>Último dato</th></tr></thead><tbody>'+todas().map(e=>{
        const a=lluvia(e,1), b=lluvia(e,24), mm=v=>v===null?'\u2014':uno.format(v)+' mm';
        return '<tr data-id="'+e.id+'" aria-selected="'+(e.id===elegida)+'"><td><button type="button">'+e.nombre+'</button><small>'+e.alt+' m · '+e.red+'</small></td>'+(e.red==='METAR'?'<td colspan="2">'+(e.texto||'\u2014')+'</td>':'<td>'+mm(a)+'</td><td>'+mm(b)+'</td>')+'<td>'+(Number.isFinite(e.temp)?uno.format(e.temp)+' °C':'\u2014')+'</td><td class="'+(viva(e)?'viva':'')+'">'+cuando(e.dato || ultimoDiario(e))+'</td></tr>';
      }).join('')+'</tbody></table>';
    }
    const ultimoDiario=e=>e.diario ? e.t0+(e.diario.length-1)*86400+43200 : null;
    // Gráfico de barras de la estación elegida: medido frente a modelos
    function detalle() {
      if (!abierto) return;
      estaciones();
      const e=CLIMA.red.find(x=>x.id===elegida), caja=$('fDetalle');
      if (!e || e.red==='METAR') { caja.innerHTML=e?.metar ? '<p class="muted">'+e.nombre+' · '+e.metar+'</p>' : ''; return; }
      const fin=CLIMA.ahoraHora(), horas=e.horas?.size ? Array.from({length:168},(_,i)=>e.horas.get(fin-(167-i)*3600)) : [];
      let v, etiqueta, x0, x1;
      const comparar=horas.some(Number.isFinite);
      if (comparar) { v=horas; etiqueta='mm por hora · 7 días'; x0=fin-167*3600; x1=fin; }
      else {
        const ult=Math.max(...(e.dias?.keys() || []),e.diario ? e.t0+(e.diario.length-1)*86400 : 0);
        v=Array.from({length:90},(_,i)=>{ const d=ult-(89-i)*86400; return CLIMA.totalDia(e,d) ?? undefined; });
        etiqueta='mm por día · últimos 90 días con archivo'; x0=ult-89*86400+21600; x1=ult+21600;
      }
      let modelo=null;
      if (comparar && CLIMA.vivo) {
        const m=CLIMA.mezclar(atlas.puntos,x0,168,{ifs:CLIMA.vivo.ifs,icon:CLIMA.vivo.icon,medidas:false});
        const w=atlas.puntos.map(p=>1/(CLIMA.km(p,e)**2+9)), s=w.reduce((a,b)=>a+b), F=NUCLEO.altitud(e.alt);
        modelo=Array.from({length:168},(_,h)=>m.P.reduce((t,p,k)=>t+w[k]*p[h],0)/s*F);
      }
      const max=Math.max(1,...v.filter(Number.isFinite),...(modelo||[])), W=400, H=104, X=i=>30+i*(W-34)/v.length, Y=y=>H-14-(H-22)*y/max;
      let svg='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Lluvia medida en '+e.nombre+'">';
      for (const t of [0,.5,1]) svg+='<path d="M30 '+Y(max*t)+'H'+(W-4)+'" stroke="#a4c8d344"/><text x="26" y="'+(Y(max*t)+3)+'" text-anchor="end">'+uno.format(max*t)+'</text>';
      v.forEach((y,i)=>{ if (y>0) svg+='<rect x="'+X(i)+'" y="'+Y(y)+'" width="'+Math.max(1,(W-34)/v.length-.4)+'" height="'+(H-14-Y(y))+'" fill="#6fd3f5"/>'; });
      if (modelo) svg+='<path d="M'+modelo.map((y,i)=>X(i+.5).toFixed(1)+' '+Y(y).toFixed(1)).join('L')+'" fill="none" stroke="#ffca79" stroke-width="1.2"/>';
      svg+='<text x="30" y="'+(H-2)+'">'+shortWeatherDate.format(x0*1000)+'</text><text x="'+(W-4)+'" y="'+(H-2)+'" text-anchor="end">'+shortWeatherDate.format(x1*1000)+'</text></svg>';
      const suma=a=>a.reduce((s,y)=>s+(Number.isFinite(y)?y:0),0);
      caja.innerHTML='<h4>'+e.nombre+' · '+etiqueta+'</h4>'+svg+'<p class="muted"><span style="color:#6fd3f5">Medido</span>: '+uno.format(suma(v))+' mm'+(modelo?' · <span style="color:#ffca79">Modelos y satélite</span>: '+uno.format(suma(modelo.filter((_,i)=>Number.isFinite(v[i]))))+' mm en las mismas horas':'')+(e.red==='FCD'?' · Fundación Charles Darwin (CC BY-NC-SA 4.0)':e.red==='GSC-USFQ'?' · Galápagos Science Center y USFQ':'')+'.</p>';
    }
    function pintar(que) {
      if (que==='estaciones') dibujarPines();
      if (!abierto) return;
      lista(); estaciones();
      if (que==='estaciones') detalle();
    }
    $('fEstaciones').addEventListener('click',ev=>{ const f=ev.target.closest('[data-id]'); if (!f) return; elegida=f.dataset.id; detalle(); const e=CLIMA.red.find(x=>x.id===elegida); if (e.isla===cfg.clave) volarA(...local(e),6); });
    $('fCerrar').addEventListener('click',()=>{ openToolPanel(null); $('fuentesToggle').focus(); });
    window.addEventListener('keydown',e=>{ if (abierto && !attributeDialog.open && e.key==='Escape') $('fCerrar').click(); });
    $('fActualizar').addEventListener('click',()=>{ consultarVivos(true); refreshLiveWeather(true); });
    // ---- estación propia
    const lugar=()=>{
      const v=$('fSitio').value, e=CLIMA.red.find(x=>x.id===v);
      if (e) return {nombre:e.nombre,lat:e.lat,lon:e.lon,alt:e.alt};
      const lat=Number($('fLat').value), lon=Number($('fLon').value), alt=Number($('fAlt').value);
      if (!(lat>-2&&lat<1) || !(lon>-92.5&&lon<-88.5)) throw Error('Escribe la latitud y la longitud de la estación en grados decimales (por ejemplo −0,7437 y −90,3036).');
      return {nombre:$('fNombre').value.trim()||'Estación propia',lat,lon,alt:Number.isFinite(alt)?alt:0};
    };
    CLIMA.red.filter(e=>e.red==='FCD'||e.red==='GSC-USFQ').forEach(e=>$('fSitio').add(new Option(e.nombre+' ('+e.red+')',e.id)));
    $('fSitio').add(new Option('Otra ubicación\u2026','otra'));
    $('fSitio').addEventListener('change',()=>{ $('fOtra').hidden=$('fSitio').value!=='otra'; });
    function cargar(texto) {
      const r=CLIMA.leerCSV(texto,lugar());
      $('fAviso').textContent=r.n+' registros '+(r.horario?'por horas':'diarios')+', del '+r.desde.split('-').reverse().join('/')+' al '+r.hasta.split('-').reverse().join('/')+'. La lluvia combinada ya los usa.';
      repetirVivo(); sat.update(true);
    }
    $('fArchivo').addEventListener('change',async()=>{
      const f=$('fArchivo').files[0];
      if (!f) return;
      try { cargar(await f.text()); } catch (e) { $('fAviso').textContent=e.message; }
      $('fArchivo').value='';
    });
    let urlPropia='';
    async function leerURL() {
      const r=await fetch(urlPropia,{signal:AbortSignal.timeout(30000),cache:'no-store'});
      if (!r.ok) throw Error('La dirección respondió con el error '+r.status+'.');
      const t=await r.text();
      // También acepta JSON con una lista de registros {fecha, lluvia}
      if (/^\s*[\[{]/.test(t)) {
        const j=JSON.parse(t), filas=Array.isArray(j)?j:Object.values(j).find(Array.isArray);
        if (!filas?.length) throw Error('El JSON no trae una lista de registros.');
        const c=Object.keys(filas[0]);
        cargar([c.join(';'),...filas.map(f=>c.map(k=>f[k]??'').join(';'))].join('\n'));
      } else cargar(t);
    }
    $('fUrlBoton').addEventListener('click',async()=>{
      try { urlPropia=new URL($('fUrl').value.trim()).href; } catch { $('fAviso').textContent='Escribe una dirección completa, que empiece por https://'; return; }
      $('fAviso').textContent='Leyendo\u2026';
      try { await leerURL(); } catch (e) { urlPropia=''; $('fAviso').textContent=e instanceof TypeError ? 'No se pudo leer. El servidor debe permitir la consulta desde otras páginas (CORS).' : e.message; }
    });
    // ---- parámetros del modelo
    const controles=[['pCN','dcn',v=>(v>0?'+':'')+v],['pManning','nc',v=>v.toFixed(3).replace('.',',')],['pLlanura','nl',v=>v.toFixed(3).replace('.',',')],['pLecho','lecho',v=>v+' mm/h'],['pMemoria','memoria',v=>v+' días']];
    let retraso;
    const recalcular=()=>{ clearTimeout(retraso); retraso=setTimeout(()=>{ prepararCuenca(); if (weatherSeries.length) selectWeatherHour(weatherIndex,followWeatherNow); sat.update(true); },120); };
    function mostrarParametros() {
      for (const [id,k,f] of controles) { $(id).value=par[k]; $(id+'V').textContent=f(par[k]); }
      const auto=humedadElegida===null;
      $('pHumedadAuto').checked=auto; $('pHumedad').disabled=auto;
      const w=modelo?.humedad ?? humedadSMAP?.w ?? .4;
      if (auto) $('pHumedad').value=Math.round(w*100);
      $('pHumedadV').textContent=Math.round((auto?w:humedadElegida)*100)+' %'+(auto?' · '+(datosClima?.humedad!==undefined?'escenario':humedadSMAP?'SMAP':'supuesta'):'');
    }
    for (const [id,k] of controles) $(id).addEventListener('input',()=>{ par[k]=Number($(id).value); mostrarParametros(); recalcular(); });
    $('pHumedad').addEventListener('input',()=>{ humedadElegida=Number($('pHumedad').value)/100; mostrarParametros(); recalcular(); });
    $('pHumedadAuto').addEventListener('change',()=>{ humedadElegida=$('pHumedadAuto').checked ? null : Number($('pHumedad').value)/100; mostrarParametros(); recalcular(); });
    $('pRestablecer').addEventListener('click',()=>{ Object.assign(par,NUCLEO.base,{cn:[...NUCLEO.base.cn]}); humedadElegida=null; mostrarParametros(); recalcular(); });
    $('estacionesToggle').addEventListener('change',()=>dibujarPines());
    CLIMA.escuchar(pintar);
    setInterval(()=>{ if (abierto) { lista(); estaciones(); } dibujarPines(); },60000);
    setInterval(()=>{ if (urlPropia) leerURL().catch(()=>{}); },10*60000);
    dibujarPines();
    return {show(on){ abierto=on; if (on) { lista(); estaciones(); detalle(); mostrarParametros(); } },ubicar,mostrarParametros};
  })();
  // Vuela a un punto del mapa con una distancia dada (km)
  function volarA(x,z,distancia) {
    cancelFlight();
    updateFollow(false);
    const target=new T.Vector3(x,landHeight(x,z),z), dir=camera.position.clone().sub(controls.target).normalize();
    dir.y=Math.max(.45,dir.y);
    fly={start:performance.now(),from:camera.position.clone(),oldTarget:controls.target.clone(),target,to:target.clone().addScaledVector(dir.normalize(),distancia)};
  }
  // Ficha de un cruce al pulsarlo en el mapa
  const ficha=$('fichaCruce'), rayo=new T.Vector3();
  let pulsado=null;
  function describirCruce(i,x,y) {
    const c=route.cruces[i], s=estadoCruces[i];
    ficha.innerHTML='<b>'+c.id+'</b><em style="color:'+COLOR_ESTADO[s?.k ?? 0]+'">'+(s ? ESTADOS[s.k] : 'Sin datos')+'</em><span>'+c.tipo+' · '+c.rio.toLowerCase()+'</span><span>Área aportante '+flowFormatter.format(c.a)+' km²</span>'+
      (s ? '<span>Caudal '+flowFormatter.format(s.q)+' m³/s · calado '+Math.round(s.h*100)+' cm · '+flowFormatter.format(s.v)+' m/s</span>' : '');
    ficha.hidden=false;
    ficha.style.left=Math.min(innerWidth-ficha.offsetWidth-10,Math.max(10,x+14))+'px';
    ficha.style.top=Math.min(innerHeight-ficha.offsetHeight-10,Math.max(10,y-ficha.offsetHeight-10))+'px';
    pulsado=i;
  }
  let toque=null;
  renderer.domElement.addEventListener('pointerdown',e=>{ toque=[e.clientX,e.clientY]; });
  renderer.domElement.addEventListener('pointerup',e=>{
    if (!toque || Math.hypot(e.clientX-toque[0],e.clientY-toque[1])>6 || document.body.classList.contains('measuring') || !route) return;
    let mejor=null, cerca=19;
    for (const s of cruceGroup.children) {
      if (!s.visible) continue;
      rayo.copy(s.position).project(camera);
      if (rayo.z>1) continue;
      const d=Math.hypot((rayo.x+1)*innerWidth/2-e.clientX,(1-rayo.y)*innerHeight/2-e.clientY);
      if (d<cerca) { cerca=d; mejor=s.userData.i; }
    }
    if (mejor===null) { ficha.hidden=true; pulsado=null; } else describirCruce(mejor,e.clientX,e.clientY);
  });
  controls.addEventListener('start',()=>{ ficha.hidden=true; });

  // Estaciones cada 10 min; los modelos y el satélite se consultan con la serie del mapa
  let ultimaVivos=-1e9;
  function consultarVivos(forzar=false) {
    if (!forzar && performance.now()-ultimaVivos<9*60000) return;
    ultimaVivos=performance.now();
    CLIMA.aeropuertos();
    CLIMA.estacionesGSC().then(ok=>{ if (ok) { repetirVivo(); describirFuentes(); sat.update(true); } });
  }

  function buildStages(route) {
    const stage = [
      { p: 0, key: 'rain', name: 'Lluvia', title: 'Lluvia en la cabecera', note: chapterDescriptions.rain, point: route.source },
      { p: runoffStart, key: 'runoff', name: 'Escurrimiento', title: 'El agua baja por las laderas', point: slopeFocus(),
        note: 'Las flechas se mueven cuesta abajo por toda la cuenca hasta los ríos azules. Cada flecha muestra la dirección local del agua sobre el terreno.' },
      { p: prelude, key: 'source', name: 'Nacimiento', title: 'Nacimiento de los cauces', note: chapterDescriptions.source, point: route.source }
    ];
    const visited = new Set();
    const orderedJoins = route.joins.filter(j => j.main && j.position > 0 && j.position < .97).sort((a, b) => a.position - b.position);
    const equalJoins = orderedJoins.filter(j => j.before.filter(k => k === j.after - 1).length >= 2);
    for (const join of (equalJoins.length ? equalJoins : orderedJoins.slice(0, 1))) {
      if (visited.has(join.after)) continue;
      visited.add(join.after);
      const rise = join.before.filter(o => o === join.after - 1).length >= 2;
      const formula = join.before.join(' + ') + ' \u2192 ' + join.after;
      stage.push({
        p: travelProgress(join.position), key: 'join', name: 'Unión ' + formula, title: 'Confluencia ' + formula, point: join.point,
        note: rise ? 'Al unirse dos cauces del mismo orden, el tramo aguas abajo sube un orden en la clasificación de Strahler.'
          : 'Cuando confluyen cauces de distinto orden, el tramo aguas abajo conserva el orden mayor.'
      });
    }
    const mixedJoin = orderedJoins.find(j => j.before.length === 2 && Math.min(...j.before) !== Math.max(...j.before) && j.after === Math.max(...j.before));
    if (mixedJoin) stage.push({
      p: travelProgress(mixedJoin.position), key: 'join', name: 'Afluente', title: 'Un afluente se incorpora', point: mixedJoin.point,
      note: 'Confluyen cauces de orden ' + mixedJoin.before.join(' y ') + '. Aguas abajo se conserva el orden ' + mixedJoin.after + '.'
    });
    for (const kind of ['parcel', 'road']) {
      const event = route.events.find(e => e.kind === kind);
      if (!event) continue;
      stage.push({
        p: travelProgress(event.distance / route.length), key: kind, point: event.point,
        name: kind === 'parcel' ? 'Predios' : 'Vías', title: kind === 'parcel' ? 'El cauce pasa por predios' : 'Cruce con una vía',
        note: kind === 'parcel' ? 'La línea del cauce intersecta el predio ' + event.id + '. La animación sigue el cauce en ese punto.'
          : 'El trazado del río y el de la vía coinciden aquí en el mapa (' + event.type.toLowerCase() + ').'
      });
    }
    stage.push(route.sea ? { p: coastStart, key: 'sea', name: 'Mar', title: 'Salida al mar', note: chapterDescriptions.sea, point: route.outlet } :
      { p: coastStart, key: 'sea', name: 'Fin del cauce', title: 'Fin del cauce', point: route.outlet,
        note: 'El cauce de la capa de ríos termina aquí, en la zona baja costera, sin llegar a la orilla.' });
    return stage.sort((a, b) => a.p - b.p);
  }

  function updatePlay(value) {
    playing = value;
    $('riverPlay').setAttribute('aria-pressed', String(value));
    $('riverPlay').setAttribute('aria-label', value ? 'Pausar' : 'Reproducir');
    $('riverPlay').textContent = value ? '\u2161' : '\u25b6';
  }

  function updateFollow(value) {
    follow = value;
    $('riverFollow').setAttribute('aria-pressed', String(value));
    if (value) { fly = null; dampedTarget = null; }
  }

  function routePosition() {
    if (playhead <= prelude) return [route.source[0],route.source[1],1];
    if (playhead >= coastStart && route.sea) {
      const t = Math.min(1, (playhead - coastStart) / (1 - coastStart));
      return [route.outlet[0]+(route.sea[0]-route.outlet[0])*t,route.outlet[1]+(route.sea[1]-route.outlet[1])*t,0];
    }
    const m = (playhead - prelude) / (coastStart - prelude) * route.length;
    let low = 0, high = route.path.length - 1;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (route.path[mid][2] <= m) low = mid;
      else high = mid;
    }
    const [a,b] = [route.path[low],route.path[high]];
    const t = Math.max(0, Math.min(1,(m-a[2]) / Math.max(.1,b[2]-a[2])));
    return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[3]];
  }

  function refreshStory(position) {
    progressInput.value = Math.round(playhead * 1000);
    $('riverTime').textContent = Math.round(playhead * 100) + ' % del recorrido';
    const synchronized=true;
    const inChannel=playhead>=prelude && playhead<coastStart;
    const distance=(playhead-prelude)/(coastStart-prelude)*route.length;
    const section=inChannel && synchronized ? routeSegmentAt(distance) : null;
    const speed=inChannel && synchronized ? segmentVelocity(section) : null;
    let label=playhead < runoffStart ? 'Lluvia' : playhead < prelude ? 'Escorrentía superficial' :
      playhead >= coastStart ? (route.sea ? 'Costa' : 'Fin del cauce') : 'Cauce de orden '+(section?.order ?? position[2]);
    if (inChannel && synchronized) label+=' · '+(speed===null ? 'Sin estimación' :
      speed===0 ? '0 m/s · sin flujo' : flowFormatter.format(speed)+' m/s');
    $('riverOrder').textContent=label;
    progressInput.setAttribute('aria-valuetext',Math.round(playhead*100)+' % · '+label);
    const arrival=$('riverArrivalReadout');
    arrival.textContent=section && synchronized ? 'Al final del tramo '+section.arrivalSection.index+' · '+
      durationText(speed===null ? null : speed>0 ? Math.max(0,section.arrivalSection.end-distance)/speed : Infinity) : '';
    const current = routeStages.findLast(stage => stage.p <= playhead + .0007) || routeStages[0];
    if (current !== activeStage) {
      activeStage=current;
      $('riverTitle').textContent=current.title;
    }
    const note=synchronized && !liveWeather ?
      'No hay datos para este momento. Puedes elegir otra fecha o simular una lluvia.' :
      synchronized && current.key==='rain' && !(basinAtmosphere?.rate>0) ?
      'No llueve en el momento seleccionado. Mueve la barra del tiempo o elige una lluvia real o de diseño.' :
      synchronized && inChannel && speed===0 ?
      'El tramo está seco en este momento. El recorrido se muestra como guía.' : current.note;
    if ($('riverNote').textContent!==note) $('riverNote').textContent=note;
  }

  // Encuadra la cuenca completa en el espacio que dejan los paneles; elige el giro que la muestra más grande con el norte hacia arriba.
  function basinView() {
    const compact = innerWidth <= 850, satOpen = document.body.classList.contains('sat-open');
    const side = satOpen || compact || $('graphs').hidden ? 0 : $('graphs').offsetWidth + 40;
    const satRoom = satOpen && !compact ? $('satPanel').offsetWidth + 40 : 0;
    const roomX = Math.max(140, innerWidth - side - satRoom - 90);
    const top = satOpen && compact ? 40 : 96, bottom = satOpen ? 60 : compact ? 230 : 140;
    const roomY = Math.max(120, innerHeight - (satOpen && compact ? $('satPanel').getBoundingClientRect().bottom : 0) - top - bottom);
    const focal = innerHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
    const points = [...route.rings.flat(), ...route.path].map(([x,z]) => new T.Vector3(x/1000, landHeight(x/1000,z/1000), z/1000));
    const middle = new T.Box3().setFromPoints(points).getCenter(new T.Vector3());
    let best = null;
    for (let turn = -45; turn <= 45; turn += 15) {
      const angle = turn * Math.PI / 180;
      const dir = new T.Vector3(1.404*Math.sin(angle), .83, 1.404*Math.cos(angle)).normalize();
      const right = new T.Vector3(dir.z, 0, -dir.x).normalize(), up = new T.Vector3().crossVectors(dir, right);
      const target = middle.clone(), p = new T.Vector3();
      let distance = 90, fits = false;
      for (let pass = 0; pass < 60 && !fits; pass++) {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const point of points) {
          p.copy(point).sub(target);
          const scale = focal / Math.max(.5, distance - p.dot(dir)), x = p.dot(right) * scale, y = p.dot(up) * scale;
          x0 = Math.min(x0,x); x1 = Math.max(x1,x); y0 = Math.min(y0,y); y1 = Math.max(y1,y);
        }
        const dx = (x0+x1+side)/2, dy = (y0+y1-bottom+top)/2, fill = Math.max((x1-x0)/roomX, (y1-y0)/roomY);
        fits = Math.abs(dx) < 6 && Math.abs(dy) < 6 && fill > .97 && fill <= 1.005;
        if (fits) break;
        target.addScaledVector(right, .8 * dx * distance / focal).addScaledVector(up, .8 * dy * distance / focal);
        distance *= fill > 1 ? fill : 1 - (1 - fill) * .5;
      }
      if (!best || (fits && !best.fits) || (fits === best.fits && distance < best.distance * .97)) best = { distance, fits, target,
        to: target.clone().addScaledVector(dir, Math.min(controls.maxDistance, Math.max(4.7, distance))) };
    }
    return best;
  }

  function riverOverview() {
    updateFollow(false);
    const { target, to } = basinView();
    fly = { start: performance.now(), from: camera.position.clone(), oldTarget: controls.target.clone(), target, to };
  }

  function selectRoute(index) {
    updatePlay(false);
    ficha.hidden = true;
    playhead = 0;
    activeStage = null;
    route = routeData[index];
    buildRouteVelocityProfile();
    while (hydroWater.children.length) {
      const child = hydroWater.children[0];
      hydroWater.remove(child);
      child.geometry.dispose();
      child.material.dispose();
    }
    route.connector = route.sea ? [[...route.outlet,...route.sea,0,0,-Math.hypot(route.sea[0]-route.outlet[0],route.sea[1]-route.outlet[1])]] : [];
    currentRiverMeshes.clear();
    for (let order = 1; order <= 4; order++) {
      const mesh = flowMesh(route, order);
      if (mesh) {
        hydroWater.add(mesh);
        currentRiverMeshes.set(order,mesh);
      }
    }
    coastMesh = flowMesh(route, 0, true);
    basinOutline = boundaryMesh(route.rings);
    if (coastMesh) hydroWater.add(coastMesh);
    if (basinOutline) { basinOutline.scale.y = exaggeration; hydroWater.add(basinOutline); }
    moverSitios();
    reloadRunoff();
    buildFloodMesh();
    buildCruces();
    llenarPuntos();
    routeStages = buildStages(route);
    const joins = route.joins.length;
    $('routeFacts').textContent = [
      route.basin ? displayNumber.format(route.basin.area) + ' km² de cuenca' : '',
      displayNumber.format(route.length/1000) + ' km de trayecto',
      joins + (joins === 1 ? ' confluencia en la red' : ' confluencias en la red'),
      route.cruces.length + (route.cruces.length === 1 ? ' cruce de vía' : ' cruces de vías'),
      route.predios.length + (route.predios.length === 1 ? ' predio' : ' predios')
    ].filter(Boolean).join(' · ');
    seedWeather();
    updateBasinReaches();
    if (!weatherSeries.length) { pintarRios(); updateContours(); }
    positionMapControls();
    wave.position.set((route.sea || route.outlet)[0]/1000,.007,(route.sea || route.outlet)[1]/1000);
    refreshStory(routePosition());
    riverOverview();
  }

  function advanceRiver(now) {
    const dt = lastRiverFrame ? Math.min(.18,(now-lastRiverFrame)/1000) : 0;
    lastRiverFrame = now;
    if (!route) return;
    if (!reducedMotion.matches) liveClock.value+=dt*waterPlaybackRate();
    if (playing) {
      advanceWater(dt);
      if (playhead >= 1) updatePlay(false);
    }
    if (fly) {
      const t = reducedMotion.matches ? 1 : Math.min(1,(now-fly.start)/1400);
      const n = t*t*(3-2*t);
      camera.position.lerpVectors(fly.from,fly.to,n);
      controls.target.lerpVectors(fly.oldTarget,fly.target,n);
      if (t === 1) fly = null;
    } else if (follow) {
      const inRunoff = playhead >= runoffStart && playhead < prelude;
      const [px,pz] = inRunoff ? slopeFocus() : routePosition();
      const x = px/1000, z = pz/1000;
      const next = new T.Vector3(x,landHeight(x,z)+.013,z);
      if (!dampedTarget) dampedTarget = next.clone();
      else dampedTarget.lerp(next,Math.min(1,dt*6));
      zoomVector.set(-.83,1.42,2.55).multiplyScalar(Math.max(1,.85/camera.aspect) * (inRunoff ? .62 : 1));
      zoomVector.add(dampedTarget);
      const blend = reducedMotion.matches || dt === 0 ? 1 : Math.min(1,dt*6);
      camera.position.lerp(zoomVector,blend);
      controls.target.lerp(dampedTarget,blend);
    }
  }

  const legendFrustum = new T.Frustum();
  const legendMatrix = new T.Matrix4();
  const legendBounds = new T.Box3();
  const legendSphere = new T.Sphere();
  const legendPositions = new WeakMap();

  function legendTiles(image, rect) {
    if (legendPositions.has(image)) return legendPositions.get(image);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image,0,0,64,64);
    const pixels = ctx.getImageData(0,0,64,64).data;
    const [x0,y0,x1,y1] = rect;
    const stepX = (x1-x0)/64000, stepZ = (y1-y0)/64000;
    const tiles = [];
    for (let i=0; i<4096; i++) {
      if (!pixels[i*4+3]) continue;
      const x = (x0-midX)/1000 + (i%64)*stepX;
      const z = (midY-y1)/1000 + Math.floor(i/64)*stepZ;
      const heights = [ground(x,z),ground(x+stepX,z),ground(x,z+stepZ),
        ground(x+stepX,z+stepZ),ground(x+stepX/2,z+stepZ/2)];
      tiles.push([x,z,x+stepX,z+stepZ,Math.min(...heights),Math.max(...heights)]);
    }
    legendPositions.set(image,tiles);
    return tiles;
  }

  function tilesInView(image, rect) {
    return legendTiles(image,rect).some(([x0,z0,x1,z1,y0,y1]) => {
      legendBounds.min.set(x0,y0*exaggeration-.03,z0);
      legendBounds.max.set(x1,y1*exaggeration+.08,z1);
      return legendFrustum.intersectsBox(legendBounds);
    });
  }

  function legendPointInView(x,y,z,radius) {
    legendSphere.center.set(x,y,z);
    legendSphere.radius = radius;
    return legendFrustum.intersectsSphere(legendSphere);
  }

  function meshSamplesInView(mesh, step, heightScale, radius, offset = 0) {
    if (!mesh?.visible) return false;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += step) {
      if (legendPointInView(pos.getX(i),pos.getY(i)*heightScale+offset,pos.getZ(i),radius)) return true;
    }
    return false;
  }

  const legendSeaRay = new T.Vector3();
  function seaInLegendView() {
    if (!sea.visible) return false;
    for (let row = 0; row <= 8; row++) {
      for (let col = 0; col <= 8; col++) {
        legendSeaRay.set(col/4-1,row/4-1,.3).unproject(camera).sub(camera.position);
        if (legendSeaRay.y >= 0) continue;
        const t = (sea.position.y-camera.position.y)/legendSeaRay.y;
        const x = camera.position.x+legendSeaRay.x*t, z = camera.position.z+legendSeaRay.z*t;
        if (Math.abs(x)>700 || Math.abs(z)>700) continue;
        if (Math.abs(x)<=width/2 && Math.abs(z)<=depth/2 && landHeight(x,z)>.002) continue;
        if (!terrainBlocks(x,sea.position.y,z)) return true;
      }
    }
    return false;
  }

  function updateMapLegend(scale, visible) {
    const hide = (element, hidden) => {
      if (element.hidden !== hidden) element.hidden = hidden;
    };
    legendMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const setFrustum = legendFrustum.setFromProjectionMatrix || legendFrustum.setFromMatrix;
    setFrustum.call(legendFrustum,legendMatrix);
    let anyLayer = false;
    cartographyLegendGroups.forEach((group,i) => {
      const layer = atlas.layers[i];
      const image = layer.detailTexture && scale <= 13000 ? layer.detailTexture : layer.texture;
      const inFrame = visible[i] && tilesInView(image,layer.rect);
      hide(group,!inFrame);
      anyLayer ||= inFrame;
    });
    hide($('cartographyLegendTitle'),!anyLayer);

    const floodTypesInFrame = agua?.mesh.visible ? agua.hay : [false,false];
    const runoff = arrowField.visible && meshSamplesInView(shownMesh,9,exaggeration,.035,.004);
    const rainInFrame = rain.visible && drops.some(({x,z,floor}) => legendPointInView(x,floor*exaggeration+.74,z,.8));
    const cloudsInFrame = clouds.visible && cloudBanks.some(({sprite,size}) =>
      sprite.visible && legendPointInView(sprite.position.x,sprite.position.y,sprite.position.z,size*.5));
    const contourInFrame=contourMeshes.some(mesh=>mesh.visible
      ? meshSamplesInView(mesh,2,exaggeration,.022)
      : tilesInView(mesh.material.map.image,mesh.userData.mapRect));
    const simulationVisible = [
      rainInFrame, cloudsInFrame, meshSamplesInView(basinOutline,1,exaggeration,.019), runoff, runoff,
      ...floodTypesInFrame,
      [...liveMeshes.values()].some(mesh=>meshSamplesInView(mesh,2,exaggeration,.023)),
      ...[1,2,3,4].map(order => meshSamplesInView(currentRiverMeshes.get(order),2,exaggeration,.023)),
      tracer.visible && legendPointInView(tracer.position.x,tracer.position.y,tracer.position.z,tracer.scale.x),
      meshSamplesInView(coastMesh,2,exaggeration,.022),
      wave.visible && legendPointInView(wave.position.x,wave.position.y,wave.position.z,wave.scale.x*.16),
      contourInFrame && $('contourLayer').value==='rain',
      contourInFrame && $('contourLayer').value==='temperature',
      seaInLegendView(),
      terrain.visible && tilesInView(base,atlas.bounds),
      satelite.visibles()[0], satelite.visibles()[1],
      cruceGroup.children.some((c,i) => c.visible && (estadoCruces[i]?.k ?? 0) < 3 && legendPointInView(c.position.x,c.position.y,c.position.z,.03)),
      cruceGroup.children.some((c,i) => c.visible && (estadoCruces[i]?.k ?? 0) >= 3 && legendPointInView(c.position.x,c.position.y,c.position.z,.03))
    ];
    simulationRows.forEach((row,i) => hide(row,!simulationVisible[i]));
    ['basin','parcel','crossing','road','contour'].forEach((kind,i) =>
      hide(labelLegendRows[i],!visibleLabelKinds.has(kind)));
  }

  let lastStoryFrame = 0;
  function renderRiver(now, scale, riversVisible) {
    if (!route) return;
    const live=Boolean(liveWeather && estadoRio);
    liveMeshes.forEach(mesh => { mesh.visible = live && riversVisible; });
    currentRiverMeshes.forEach(mesh => { mesh.visible = !live && riversVisible; });
    if (reducedMotion.matches) liveClock.value=0;
    liveWidth.value = Math.max(.75,Math.min(4.3,scale/21000));
    riverTime.value = playhead;
    riverPulse.value = reducedMotion.matches ? playhead*49 : now/1000;
    riverWidth.value = Math.max(.6,Math.min(5.1,scale/12500));
    hydroHeight.value = exaggeration;
    contourMeshes.forEach(mesh=>{mesh.scale.y=exaggeration;});
    if (lastExaggeration !== exaggeration) {
      hydroWater.children.forEach(child => {
        if (child.material.uniforms?.exaggeration === hydroHeight) return;
        child.scale.y = exaggeration;
      });
      lastExaggeration = exaggeration;
    }
    updateRain(now);
    if (agua) { agua.mesh.visible = $('floodToggle').checked && (agua.hay[0] || agua.hay[1]); agua.mesh.scale.y = exaggeration; }
    renderRunoff(scale);
    ubicarCruces(scale);
    const [px, pz] = routePosition(), x = px / 1000, z = pz / 1000;
    const radius = Math.max(.013, Math.min(.082, scale / 750000));
    const waterInChannel = !live || Boolean(weatherSeries[weatherIndex]?.stats?.some(stat=>stat.max>.002));
    if (coastMesh) coastMesh.visible=waterInChannel;
    tracer.visible = waterInChannel && playhead >= prelude;
    tracer.position.set(x, landHeight(x, z) + radius * .62 + .009, z);
    tracer.scale.set(radius, radius * .55, radius);
    wave.visible = waterInChannel && playhead >= coastStart && !!route.sea;
    if (wave.visible) {
      const t = reducedMotion.matches ? .6 : (now/1250)%1;
      wave.scale.setScalar(.5+t*2.4);
      wave.material.opacity = .56*(1-t);
    }
    if (now - lastStoryFrame < 85) return;
    lastStoryFrame = now;
    refreshStory(routePosition());
  }


  // One selection drives both the time series and the 3D scene.
  const graphs=(()=>{
    const panel=$('graphs'), slider=$('gRange');
    const plots=Array.from(panel.querySelectorAll('.g-plot')), tip=$('gTip');
    const distanceSlider=$('gDistance');
    const local=new Intl.DateTimeFormat('es-EC',{timeZone:'Pacific/Galapagos',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
    const dates=new Intl.DateTimeFormat('es-EC',{timeZone:'Pacific/Galapagos',day:'numeric',month:'short'});
    const years=new Intl.DateTimeFormat('es-EC',{timeZone:'Pacific/Galapagos',month:'short',year:'2-digit'});
    const whole=new Intl.NumberFormat('es-EC',{maximumFractionDigits:0});
    const decimal=new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
    const finite=Number.isFinite, clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
    const pad=value=>Math.round(value*100)/100;
    const nText=n=>!finite(n)?'\u2014':n===0?'0':Math.abs(n)<.001?(n>0?'<0,001':'\u22120,001'):
      Math.abs(n)<1?flowFormatter.format(n):Math.abs(n)>=1000?whole.format(n):decimal.format(n);
    const val=(n,u)=>finite(n)?nText(n)+' <small>'+u+'</small>':'\u2014';
    const forecast=r=>r.phase==='Pronóstico';
    const palette=['#83cfff','#78e4ce','#ffca79','#a1ceff','#bbdb91','#5fd6e4'];
    let mode='water',active=[],series=[],profile=[],profileRoute=null,enabled=false;
    let solar=null,solarSource='',frameId=0,lastMove=-1,dragStart=null;
    const graphLayers={water:$('gIsohyets'),sky:$('gIsotherms')};
    const mapLayer=$('contourLayer');
    function syncLayerControls(){
      $('gProfile').hidden=skies();
      $('gContourLegend').hidden=!true || graphLayers[mode]?.value!==mapLayer.value;
      for(const [view,input] of Object.entries(graphLayers)){
        input.parentElement.hidden=mode!==view;
        input.disabled=!true;
        input.checked=!input.disabled && mapLayer.value===input.value;
      }
    }
    function selectMapLayer(value){
      if(mapLayer.value===value)return;
      mapLayer.value=value;
      mapLayer.dispatchEvent(new Event('change'));
    }
    function activateSectionLayer(){
      const input=graphLayers[mode];
      if(input && !((!REAL || REAL.previsto) && mapLayer.value==='off'))selectMapLayer(input.value);
    }
    for(const input of Object.values(graphLayers)){
      input.addEventListener('change',()=>{
        selectMapLayer(input.checked ? input.value : 'off');
      });
    }
    mapLayer.addEventListener('change',syncLayerControls);
    const skies=()=>mode==='sky';
    function schedule(){
      if (panel.hidden || frameId) return;
      frameId=requestAnimationFrame(()=>{frameId=0;if(!panel.hidden) render();});
    }
    function setSun(value,source){
      solar=value;solarSource=source;
      if(skies())schedule();
    }
    function show(open){
      tip.hidden=true;
      if(open){
        panel.scrollTop=0;
        activateSectionLayer();
        if(route)render();
      }
    }
    function caption(r){
      if(!r)return '';
      if(r.hora!==undefined)return 'Hora '+(r.hora+1);
      const a=r.stamp*1000,b=r.until*1000;
      if(r.total===1)return dates.format(a)+' · '+local.format(a);
      if(dateISO(r.stamp-localOffset)===dateISO(r.until-localOffset))
        return dates.format(a)+(r.total===24?'':' · '+local.format(a)+'\u2013'+local.format(b));
      return dates.format(a)+' \u2013 '+dates.format(b);
    }
    function intervalLabel(r){
      if(!r)return '';
      if(r.hora!==undefined)return 'Hora '+(r.hora+1);
      const yr=new Date((r.until-localOffset)*1000).getUTCFullYear();
      const a=r.stamp*1000,b=r.until*1000;
      const when=dates.format(a)+' '+yr;
      if(r.total===1)return when+' · '+local.format(a);
      if(dateISO(r.stamp-localOffset)===dateISO(r.until-localOffset))
        return when+(r.total===24?'':' · '+local.format(a)+'\u2013'+local.format(b));
      const ya=new Date((r.stamp-localOffset)*1000).getUTCFullYear();
      return dates.format(a)+(ya!==yr?' '+ya:'')+' \u2013 '+dates.format(b)+' '+yr;
    }
    function timeTick(r){
      if(r.hora!==undefined)return 'h '+(r.hora+1);
      if(selectorLluvia.value!=='vivo')return dates.format(r.stamp*1000)+' '+local.format(r.stamp*1000);
      if(weatherRange.value==='day') return dates.format(r.stamp*1000)+' '+local.format(r.stamp*1000);
      if(weatherRanges[weatherRange.value].group==='month') return years.format(r.stamp*1000);
      return dates.format(r.stamp*1000);
    }
    function timeData(){
      const {t,escala}=puntoElegido();
      return weatherSeries.map((row,i)=>{
        const q=row.q && row.points ? row.q[t]*escala : null;
        const meteo=key=>row.points ? basinWeatherValue(row.points,p=>p.weather?.[key]) : null;
        return {x:(i+.5)/weatherSeries.length,row,rain:row.meanRain,q,h:q===null?null:route.nivel(t,q,par).h*100,temp:meteo('temperature'),wind:meteo('wind')};
      });
    }
    const altitude=p=>Math.max(0,ground(p[0]/1000,p[1]/1000)*1000);
    function routeDataForChart(){
      if(profileRoute!==route){
        profileRoute=route;
        profile=route.path.map(p=>({x:p[2]/route.length,elevation:altitude(p),distance:p[2]}));
      }
      const samples=[];
      for (const seg of arrivalSections){
        const v=enabled?segmentVelocity(seg):null;
        samples.push({x:seg.start/route.length,speed:v},{x:seg.end/route.length,speed:v});
      }
      return samples;
    }
    function routeAt(f){
      const m=clamp(f,0,1)*route.length;
      const segment=routeSegmentAt(m),part=segment?.arrivalSection;
      let i=profile.findIndex(p=>p.distance>=m);
      if(i<0)i=profile.length-1;
      const b=profile[i],a=profile[Math.max(0,i-1)];
      const t=clamp((m-a.distance)/Math.max(.001,b.distance-a.distance),0,1);
      return {x:f,distance:m,elevation:a.elevation+(b.elevation-a.elevation)*t,
        speed:enabled?segmentVelocity(segment):null,part};
    }
    function kpis(items){
      $('gKpis').innerHTML=items.map(([key,value,info])=>'<div><span>'+key+'</span><b>'+value+'</b><em>'+info+'</em></div>').join('');
    }
    const sectionTime=()=>!enabled?'\u2014':fullRiverSeconds===Infinity?'Sin flujo':fullRiverSeconds===null?'\u2014':durationText(fullRiverSeconds);
    function metrics(){
      const w=basinAtmosphere,r=weatherSeries[weatherIndex];
      if(skies()){
        kpis([['Nubosidad',val(finite(w?.cloud)?Math.round(w.cloud):null,'%'),'Cielo cubierto'],
          ['Radiación',val(w&&finite(solar)?Math.round(solar):null,'W/m²'),w?solarSource:'Sin dato'],
          ['Lluvia',val(r.meanRain,'mm'),'En el intervalo']]);
      }else{
        const a=resumenAgua, area=route.ab.reduce((s,v)=>s+v,0), corte=estadoCruces.filter(e=>e?.k>=3).length;
        const lluvia=weatherSeries.slice(Math.max(0,weatherIndex-23),weatherIndex+1).filter(f=>f.points&&f.total===1), p=lluvia.reduce((s,f)=>s+f.meanRain,0), q=lluvia.reduce((s,f)=>s+f.escorrentia,0);
        kpis([['Escorrentía',val(finite(r.escorrentia)?r.escorrentia*area*1000:null,'m³'),lluvia.length>1&&p>=1?Math.round(100*q/p)+' % de la lluvia de '+lluvia.length+' h':'En el intervalo'],
          ['Agua fuera del cauce',val(a?a.hectareas:null,'ha'),a?.encharcado>=.1?'y '+nText(a.encharcado)+' ha de charcas':'Más de 5 cm'],
          ['Tiempo total',sectionTime(),route.sea?'Hasta el mar':'Hasta la salida'],
          ['Cruces cortados',route.cruces.length?corte+' <small>de '+route.cruces.length+'</small>':'\u2014',route.cruces.length?'No cruzar o desborde':'Sin cruces críticos'],
          ['Predios con agua',a?a.predios.size+' <small>de '+route.predios.length+'</small>':'\u2014',a&&a.predios.size?'Hasta '+nText(a.maximo)+' m de calado':'Más de 5 cm'],
          ['Vías con agua',val(a?a.vias/1000:null,'km'),'de '+nText(route.viasKm)+' km']]);
      }
    }
    function summary(){
      const row=weatherSeries[weatherIndex],past=weatherSeries.filter(r=>!forecast(r)),future=weatherSeries.filter(forecast);
      const hours=list=>list.reduce((n,r)=>n+r.total,0),available=list=>list.reduce((n,r)=>n+r.count,0);
      const period=rows=>hours(rows)%24===0?(hours(rows)/24===1?'24 h':whole.format(hours(rows)/24)+' días'):whole.format(hours(rows))+' h';
      const label=(txt,v)=>'<span>'+txt+' &nbsp;<b>'+v+'</b></span>';
      const sum=rows=>!available(rows)?'\u2014':val(rows.reduce((n,r)=>n+(r.meanRain??0),0),'mm')+(available(rows)<hours(rows)?' *':'');
      let totals='',info='';
      if(skies()){
        const history=series.filter(p=>!forecast(p.row));
        const temps=history.map(p=>p.temp).filter(finite),wind=history.map(p=>p.wind).filter(finite);
        totals=label('Temperatura',temps.length?nText(Math.min(...temps))+' \u2013 '+val(Math.max(...temps),'°C'):'\u2014')+
          label('Viento máximo',wind.length?val(Math.max(...wind),'km/h'):'\u2014');
        info='Extremos de los valores por intervalo en '+period(past)+', sin pronóstico.';
      }else{
        totals=label('Lluvia · '+period(past),sum(past));
        if(future.length) totals+=label('Previsión · '+period(future),sum(future));
        else {
          const flows=series.map(s=>s.q).filter(finite);
          totals+=label('Caudal máximo',flows.length?val(Math.max(...flows),'m³/s'):'\u2014');
        }
        const endpoints=weatherSeries[0].hora!==undefined?'48 horas':weatherRange.value==='day'?caption(past[0])+' \u2013 '+caption(past.at(-1)):
          dates.format(past[0].stamp*1000)+' '+new Date((past[0].stamp-localOffset)*1000).getUTCFullYear()+' \u2013 '+
          dates.format(past.at(-1).until*1000)+' '+new Date((past.at(-1).until-localOffset)*1000).getUTCFullYear();
        info=endpoints+' · '+whole.format(available(past))+'/'+whole.format(hours(past))+' h.';
      }
      const incomplete=weatherSeries.some(r=>r.count<r.total);
      if(incomplete)info+=' * Faltan horas. Se muestran solo los datos disponibles.';
      if(row && row.count<row.total && enabled)info+=' Intervalo parcial · '+row.count+'/'+row.total+' h.';
      const cached=$('liveFlowStatus').textContent.startsWith('Última hora conservada');
      if(cached)info+=' '+$('liveFlowStatus').textContent;
      $('gTotals').innerHTML=totals;
      $('gCoverage').textContent=info;
      $('gCoverage').classList.toggle('g-warn',cached||incomplete);
    }
    function updateGuide(){
      $('gExplanation').innerHTML=
        (skies()?'<p>La temperatura, la nubosidad y el viento son promedios del intervalo. La radiación procede de GOES-19 cuando hay cobertura; si falta, del modelo.</p>':
        '<p>La lluvia es la media de la cuenca, ya corregida por altitud. El caudal es el máximo del intervalo en el punto elegido. La línea discontinua marca el cauce lleno: por encima de ella el agua sale a la llanura.</p><p>El calado es la profundidad del agua medida desde el fondo del cauce.</p>')+
        '<p>Pulsa un gráfico para mover el mapa a esa hora. El sombreado ámbar es pronóstico.</p>';
    }
    function niceScale(data,key){
      const values=data.map(p=>p[key]).filter(finite);
      if(!values.length)return null;
      const mn=Math.min(...values),mx=Math.max(...values);
      const start=key==='temp'?mn-.25:0,end=key==='temp'?mx+.25:Math.max(mx,.001);
      const rough=(end-start)/2,base=10**Math.floor(Math.log10(rough));
      const step=([1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(t=>t*base>=rough)||10)*base;
      const lo=Math.floor(start/step)*step,hi=Math.ceil(end/step)*step;
      return {lo,hi:Math.max(lo+step,hi)};
    }
    const trimTick=n=>n!==0&&Math.abs(n)<.001?n.toExponential(0).replace('.',','):nText(n);
    function plot(index,desc){
      const {data,key,title,unit,color,bars,spatial}=desc;
      const el=plots[index],W=Math.round(el.clientWidth),H=Math.round(el.clientHeight),bottom=H-18,top=8;
      if (W<120 || H<40) return;
      const range=niceScale(data,key);
      $('gTitle'+index).textContent=title+' · '+unit;
      $('gVal'+index).style.setProperty('--value-color',color);
      el.setAttribute('viewBox','0 0 '+W+' '+H);
      const left=44,right=W-8,width=right-left;
      const X=f=>pad(left+width*f),Y=v=>range?pad(bottom-(v-range.lo)/(range.hi-range.lo)*(bottom-top)):bottom;
      Object.assign(desc,{X,Y,left,width});
      const tick=(x,y,str,anchor='middle')=>'<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'">'+str+'</text>';
      if(!range){el.innerHTML='<text x="50%" y="54%" text-anchor="middle" class="g-empty">Sin datos para este gráfico</text>';return;}
      const id='gradG'+index,gap='noG'+index,step=width/data.length;
      let out='<defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".34"/><stop offset="1" stop-color="'+color+'" stop-opacity=".025"/></linearGradient>'+
        '<pattern id="'+gap+'" patternUnits="userSpaceOnUse" width="5" height="5"><path d="M0 5L5 0" stroke="#aac4d6" opacity=".33"/></pattern></defs>';
      let stroke=color;
      if(key==='speed'){
        // Anchor the colour scale to physical speeds even when the vertical axis rescales.
        const stops=riverSpeedColors.map((hex,i)=>
          '<stop offset="'+i/(riverSpeedColors.length-1)+'" stop-color="'+hex+'"/>').join('');
        out+='<defs><linearGradient id="riverSpeedStroke" gradientUnits="userSpaceOnUse" '+
          'x1="0" x2="0" y1="'+Y(0)+'" y2="'+Y(4)+'" spreadMethod="pad">'+stops+'</linearGradient></defs>';
        stroke='url(#riverSpeedStroke)';
      }
      if(!spatial){
        const first=data.findIndex(d=>forecast(d.row));
        if(first>=0)out+='<rect x="'+X(first/data.length)+'" y="'+top+'" width="'+pad((data.length-first)*step)+'" height="'+(bottom-top)+'" fill="#f8b865" opacity=".105"/>';
        data.forEach((d,i)=>{if(!finite(d[key]))out+='<rect x="'+X(i/data.length)+'" y="'+top+'" width="'+pad(step)+'" height="'+(bottom-top)+'" fill="url(#'+gap+')"/>';});
      }
      for(const t of [0,.5,1]){
        const value=range.lo+(range.hi-range.lo)*t,y=Y(value);
        out+='<path d="M'+left+' '+y+'H'+right+'" stroke="#a4c8d3" stroke-width=".8" opacity="'+(t?.24:.48)+'" fill="none"/>'+tick(left-6,y+3,trimTick(value),'end');
      }
      if(bars){
        const widthBar=Math.max(1,Math.min(29,step*.69));
        data.forEach(d=>{
          const v=d[key];if(!finite(v)||v<=0)return;
          const h=Math.max(1,bottom-Y(v));
          out+='<rect x="'+pad(X(d.x)-widthBar/2)+'" y="'+pad(bottom-h)+'" width="'+pad(widthBar)+'" height="'+pad(h)+'" rx="'+Math.min(1.5,widthBar*.15)+'" fill="'+(forecast(d.row)?'#f6c477':color)+'" opacity=".91"/>';
        });
      }else{
        let run=[],future=false;
        function flush(){
          if(!run.length)return;
          const path='M'+run.map(p=>p[0]+' '+p[1]).join('L');
          out+='<path d="'+path+'V'+bottom+'H'+run[0][0]+'Z" fill="url(#'+id+')"/>';
          out+='<path d="'+path+'" fill="none" stroke="'+stroke+'" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" '+(future?'stroke-dasharray="4 3"':'')+'/>';
          if(run.length===1)out+='<circle cx="'+run[0][0]+'" cy="'+run[0][1]+'" r="2.2" fill="'+stroke+'"/>';
          run=[];
        }
        for(const d of data){
          if(!finite(d[key])){flush();continue;}
          if(d.row&&forecast(d.row)&&!future){const prev=run.at(-1);flush();if(prev)run.push(prev);future=true;}
          run.push([X(d.x),Y(d[key])]);
        }
        flush();
      }
      if(desc.linea && range && desc.linea<=range.hi*1.001)out+='<path d="M'+left+' '+Y(desc.linea)+'H'+right+'" stroke="#ff9a57" stroke-dasharray="5 4" stroke-width="1.1" fill="none"/>'+tick(right-3,Y(desc.linea)-3,'cauce lleno','end');
      const ticks=spatial?4:Math.min(data.length,W<360?3:weatherRange.value==='day'||W<405?4:5);
      for(let j=0;j<ticks;j++){
        const f=j/Math.max(1,ticks-1),i=Math.round(f*(data.length-1));
        const anchor=j===0?'start':j===ticks-1?'end':'middle';
        const label=spatial?nText(route.length*f/1000)+(j===ticks-1?' km':''):timeTick(data[i].row);
        out+=tick(X(spatial?f:j===0?0:j===ticks-1?1:data[i].x),H-3,label,anchor);
      }
      out+='<line class="g-mark" y1="3" y2="'+(bottom+2)+'" stroke="#fff0c3" stroke-width="1.4"/><circle class="g-point" r="4" stroke="#07212b" stroke-width="1.7" fill="#fff0c3"/>';
      el.innerHTML=out;
      desc.rule=el.querySelector('.g-mark');desc.dot=el.querySelector('.g-point');
    }
    function setMarker(point,spatial){
      active.forEach((chart,i)=>{
        if(chart.spatial!==spatial)return;
        const {X,Y,key,unit,rule,dot}=chart,value=point[key];
        $('gVal'+i).innerHTML=val(value,unit);
        if(!rule)return;
        const x=X(point.x);
        rule.setAttribute('x1',x);rule.setAttribute('x2',x);
        dot.style.display=finite(value)?'':'none';
        if(finite(value)){dot.setAttribute('cx',x);dot.setAttribute('cy',Y(value));}
      });
    }
    function move(now,force=false){
      if(panel.hidden||skies()||!active[3]||!profile.length||!force&&now-lastMove<75)return;
      const f=clamp((playhead-prelude)/(coastStart-prelude),0,1);
      if(!force && distanceSlider.value===String(Math.round(f*10000)))return;
      lastMove=now;
      const p=routeAt(f);
      setMarker(p,true);
      distanceSlider.value=Math.round(f*10000);
      const text=nText(p.distance/1000)+' km · '+(p.part?'Tramo '+p.part.index+' · Orden '+p.part.order:'Sin tramo');
      distanceSlider.setAttribute('aria-valuetext',text);
      $('gDistanceLabel').textContent=text;
    }
    function render(){
      if(!route||panel.hidden)return;
      const sync=true;
      const sameQuery=loadedWeatherQuery===consulta();
      const hasData=sync&&sameQuery&&weatherSeries.length>0;
      const read=hasData?weatherSeries[weatherIndex]:null;
      const loading=weatherLoading&&!hasData;
      enabled=Boolean(read?.points);
      active=[];tip.hidden=true;
      panel.dataset.mode=mode;
      syncLayerControls();
      $('gNotice').hidden=hasData && (enabled || skies());
      $('gRetry').hidden=loading || !!hasData;
      $('gText').textContent=loading?'Consultando el periodo seleccionado\u2026':!hasData?'Sin datos meteorológicos para este periodo.':
        'Sin información de caudal en este intervalo. Se muestra la altitud.';
      $('gSelection').hidden=!hasData;
      $('gData').hidden=!hasData;
      if(read){
        $('gWhen').classList.toggle('future',forecast(read));
        $('gWhen').innerHTML='<b>'+read.phase+'</b> · '+intervalLabel(read)+
          (!read.points?'<small>Sin datos</small>':read.total>1?'<small>'+read.count+' de '+read.total+' h disponibles</small>':'');
        $('gPrev').disabled=weatherIndex<=0;
        $('gNext').disabled=weatherIndex>=weatherSeries.length-1;
        $('gNow').disabled=read.phase==='Actual' && followWeatherNow && !weatherDate.value;
      }
      if(hasData){
        series=timeData();
        const rain={key:'rain',title:'Lluvia del intervalo',unit:'mm',color:palette[0],data:series,bars:true,spatial:false};
        if(skies()){
          active.push({key:'temp',title:'Temperatura',unit:'°C',color:palette[2],data:series,spatial:false},
            {key:'wind',title:'Viento',unit:'km/h',color:palette[3],data:series,spatial:false},rain);
        }else{
          const punto=puntoElegido();
          active.push(rain,{key:'q',title:'Caudal · '+punto.nombre,unit:'m³/s',color:palette[1],data:series,spatial:false,linea:route.hidraulica(par).cap[punto.t]},
            {key:'h',title:'Calado · '+punto.nombre,unit:'cm',color:palette[5],data:series,spatial:false,linea:route.tirante[punto.t]*100});
        }
        slider.max=weatherSeries.length-1;slider.value=weatherIndex;
        slider.setAttribute('aria-label','Momento del mapa');
        slider.setAttribute('aria-valuetext',$('weatherStamp').textContent);
        $('gKey').innerHTML='<span><i></i>Estimación</span>'+
          (weatherSeries.some(forecast)?'<span><i class="g-pred"></i>Pronóstico</span>':'')+
          (series.some(d=>active.some(c=>!finite(d[c.key])))?'<span><i class="g-gap"></i>Sin datos</span>':'')+
          '<span>Hora de Galápagos</span>';
      }
      if(!skies()){
        const segments=routeDataForChart();
        active[3]={key:'elevation',title:'Altitud del cauce',unit:'m',color:palette[4],data:profile,spatial:true};
        if(enabled)active[4]={key:'speed',title:'Velocidad por tramo',unit:'m/s',color:palette[5],data:segments,spatial:true};
        const drop=profile[0].elevation-profile.at(-1).elevation;
        const facts=[['Longitud',val(route.length/1000,'km')],['Descenso neto',val(Math.round(drop),'m')],
          ['Área',val(route.basin.area,'km²')],['Tramos',arrivalSections.length]];
        $('gRouteMetrics').innerHTML=facts.map(([label,value])=>'<span>'+label+' <b>'+value+'</b></span>').join('');
      }
      plots.forEach((el,i)=>{
        el.parentElement.hidden=!active[i];
        if(active[i])plot(i,active[i]);
      });
      if(hasData){
        metrics();
        summary();
        slider.style.setProperty('--g-half',active[0].width/(2*series.length)+'px');
        setMarker(series[weatherIndex],false);
      }
      if(!skies())move(performance.now(),true);
    }
    function select(index){
      if(panel.hidden || !weatherSeries.length || loadedWeatherQuery!==consulta())return;
      const i=clamp(index,0,weatherSeries.length-1);
      if(i!==weatherIndex)selectWeatherHour(i);
    }
    function seek(fraction){
      updatePlay(false);
      playhead=travelProgress(clamp(fraction,0,1));
      move(performance.now(),true);
    }
    function pick(event,chart){
      const rect=event.currentTarget.getBoundingClientRect();
      const fraction=clamp((event.clientX-rect.left-chart.left)/chart.width,0,1);
      return {fraction,index:Math.min(series.length-1,Math.floor(fraction*series.length))};
    }
    function tooltip(event,i){
      const chart=active[i];
      if(!chart||event.pointerType==='touch'||!finite(chart.width))return;
      const {fraction,index}=pick(event,chart);
      const point=chart.spatial?routeAt(fraction):series[index];
      const heading=chart.spatial?nText(point.distance/1000)+' km desde el inicio':point.row.phase+' · '+intervalLabel(point.row);
      const values=active.filter(c=>c.spatial===chart.spatial).map(c=>c.title+' · '+(finite(point[c.key])?nText(point[c.key])+' '+c.unit:'Sin dato'));
      tip.textContent=[heading,...values].join('\n');
      const group=chart.spatial?$('gProfileFigures'):$('gFigures');
      if(tip.parentElement!==group)group.append(tip);
      const box=group.getBoundingClientRect(),x=event.clientX-box.left;
      tip.hidden=false;
      tip.style.left=clamp(x>box.width/2?x-tip.offsetWidth-12:x+12,0,Math.max(0,box.width-tip.offsetWidth))+'px';
      const bounds=event.currentTarget.getBoundingClientRect();
      tip.style.top=(bounds.top-box.top>=tip.offsetHeight ? bounds.top-box.top-tip.offsetHeight : bounds.bottom-box.top)+'px';
    }
    plots.forEach((el,i)=>{
      el.addEventListener('pointermove',e=>tooltip(e,i));
      el.addEventListener('pointerleave',()=>{tip.hidden=true;});
      el.addEventListener('pointerdown',e=>{if(e.isPrimary&&e.button===0)dragStart=[e.clientX,e.clientY];});
      el.addEventListener('pointercancel',()=>{dragStart=null;});
      el.addEventListener('click',event=>{
        const chart=active[i];if(!chart||!finite(chart.width))return;
        if(dragStart&&Math.hypot(event.clientX-dragStart[0],event.clientY-dragStart[1])>9)return;
        const p=pick(event,chart);
        tip.hidden=true;
        if(chart.spatial)seek(p.fraction);else select(p.index);
      });
    });
    slider.addEventListener('input',()=>select(slider.valueAsNumber));
    distanceSlider.addEventListener('input',()=>seek(distanceSlider.valueAsNumber/10000));
    $('gPrev').addEventListener('click',()=>select(weatherIndex-1));
    $('gNext').addEventListener('click',()=>select(weatherIndex+1));
    $('gNow').addEventListener('click',()=>$('weatherNow').click());
    $('gRetry').addEventListener('click',()=>refreshLiveWeather(true));
    $('gClose').addEventListener('click',()=>{openToolPanel(null);$('graphsToggle').focus();});
    window.addEventListener('keydown',e=>{
      if(!panel.hidden && !e.defaultPrevented && e.key==='Escape' && !e.target.matches('input,select'))$('gClose').click();
    });
    updateGuide();
    const tabs=Array.from($('gModes').children);
    tabs.forEach(b=>b.addEventListener('click',()=>{
      mode=b.dataset.viewGraph;
      $('gRouteControls').hidden=skies();
      updateGuide();
      activateSectionLayer();
      tabs.forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
      $('gDetails').open=false;
      active=[];
      render();
    }));
    const watch=new ResizeObserver(()=>{
      const toolbar=document.querySelector('#tools .tool-buttons');
      document.documentElement.style.setProperty('--g-inset',Math.ceil(toolbar.getBoundingClientRect().bottom+12)+'px');
      schedule();
    });
    watch.observe(document.querySelector('#tools .tool-buttons'));
    watch.observe(plots[0]);
    window.addEventListener('resize',schedule);
    return {show,schedule,setSun,move};
  })();
  const nivelesCuenca = routeData.length>6 ? ' · '+routeData.length+' cuencas' : '';
  routeData.forEach((value,i) => {
    const option = document.createElement('option');
    option.value = i;
    option.textContent = value.basin.code + ' · ' + displayNumber.format(value.basin.area) + ' km²';
    $('basinSelect').append(option);
  });
  $('basinSelect').addEventListener('change', () => selectRoute(Number($('basinSelect').value)));
  $('riverSpeed').addEventListener('change',updatePlaybackReadout);
  $('riverPlay').addEventListener('click', () => {
    if (playing) { updatePlay(false); return; }
    if (playhead >= 1) playhead = 0;
    if (playhead < .008) updateFollow(true);
    updatePlay(true);
  });
  progressInput.addEventListener('input', () => { playhead = Number(progressInput.value)/1000; updatePlay(false); });
  $('riverFollow').addEventListener('click', () => updateFollow(!follow));
  $('riverOverview').addEventListener('click', riverOverview);
  function releaseRiverCamera() { updateFollow(false); fly = null; }
  controls.addEventListener('start', releaseRiverCamera);
  for (const id of ['zoomIn','zoomOut','north']) $(id).addEventListener('click',releaseRiverCamera);
  effectObjects();
  $('liveRefresh').addEventListener('click', () => refreshLiveWeather());
  $('weatherNow').title='Volver al último momento disponible';
  $('liveFlowPanel').addEventListener('toggle',positionMapControls);
  weatherRange.addEventListener('change', () => { selectorLluvia.value='vivo'; refreshLiveWeather(true); });
  weatherDate.addEventListener('change', () => {
    if (!weatherDate.validity.valid) { weatherDate.reportValidity(); return; }
    selectorLluvia.value='vivo';
    followWeatherNow = true;
    refreshLiveWeather(true);
  });
  function puntoElegido() {
    const c=route.cruces[$('gPunto').value];
    return c ? {t:c.t,escala:c.a/route.t.A[c.t],nombre:c.id} : {t:route.salida,escala:1,nombre:'salida de la cuenca'};
  }
  function llenarPuntos() {
    $('gPunto').replaceChildren(new Option('Salida de la cuenca',''),...route.cruces.map((c,i)=>new Option(c.id+' · '+c.tipo+' · '+flowFormatter.format(c.a)+' km²',i)));
  }
  $('floodToggle').addEventListener('change',()=>updateContours(true));
  $('gPunto').addEventListener('change',()=>{
    const c=route.cruces[$('gPunto').value];
    if (c) volarA(c.x/1000,c.z/1000,2.4); else riverOverview();
    graphs.schedule();
  });
  selectorLluvia.addEventListener('change',()=>{
    reproducirHoras(false);
    followWeatherNow=selectorLluvia.value==='vivo';
    refreshLiveWeather(true);
  });
  // Recorre la barra del tiempo hora a hora
  let relojHoras=0;
  function reproducirHoras(on) {
    clearInterval(relojHoras);
    relojHoras=0;
    $('gHoras').setAttribute('aria-pressed',String(on));
    $('gHoras').textContent=on ? '\u2161 Pausar' : '\u25b6 Ver hora a hora'; INUN?.corre(on);
    if (!on || !weatherSeries.length) return;
    if (weatherIndex>=weatherSeries.length-1) selectWeatherHour(0);
    relojHoras=setInterval(()=>{
      if (!weatherSeries.length || weatherIndex>=weatherSeries.length-1) { reproducirHoras(false); return; }
      selectWeatherHour(weatherIndex+1);
    },600);
  }
  $('gHoras').addEventListener('click',()=>reproducirHoras(!relojHoras));
  $('contourLayer').addEventListener('change',updateContours);
  $('contourPeriod').addEventListener('change',updateContours);
  weatherHour.addEventListener('input', () => selectWeatherHour(Number(weatherHour.value)));
  $('weatherNow').addEventListener('click', () => {
    if (weatherDate.value) {
      weatherDate.value='';
      followWeatherNow=true;
      refreshLiveWeather(true);
    } else selectWeatherHour(weatherSeries.findIndex(row=>row.phase==='Actual'),true);
  });
  weatherChart.addEventListener('click',event => {
    const bounds = weatherChart.getBoundingClientRect();
    const fraction = (event.clientX-bounds.left-weatherGraph.left)/
      (bounds.width-weatherGraph.left-weatherGraph.right);
    selectWeatherHour(Math.floor(fraction*weatherSeries.length));
  });
  // SAT · Evalúa todas las cuencas con predios y vías con la misma lluvia y el mismo modelo del mapa.
  const sat=(()=>{
    const panel=$('satPanel'), fields=['Lluvia 24 h','Intensidad 1 h','Caudal en la salida'], units=['mm','mm/h','m³/s'];
    const names=['Bajo umbrales','Vigilancia','Atención','Alerta alta','Sin datos'];
    const colors=['#68dfb6','#ffdb66','#ffa05e','#ff7881','#b1c1ce'];
    const actions=['Mantén el seguimiento. Puede haber amenazas locales sin detectar.',
      'Revisa la evolución y los avisos del INAMHI. Precaución en los cruces de cauces.',
      'Consulta a las autoridades locales antes de desplazarte por cruces de agua.',
      'Evita cruzar cauces con agua y sigue las indicaciones de las autoridades.',
      'Consulta los avisos oficiales. Faltan datos para evaluar el riesgo.'];
    const hour=3600, days=86400;
    // Umbrales a nivel del mar: 35 mm se superan unas 3 veces al año en Puerto Ayora, 60 mm cada 2 años y 105 mm cada 5 (máximos anuales 1965-2026).
    const LLUVIA24=[35,60,105], INTENSIDAD=[15,30,37];
    const fmt=(n,d=1)=>Number.isFinite(n)?n.toLocaleString('es-EC',{minimumFractionDigits:0,maximumFractionDigits:Math.abs(n)>=100?0:d}):'\u2014';
    const date=t=>new Date((t-21600)*1000).toISOString();
    const label=t=>date(t).slice(8,10)+'/'+date(t).slice(5,7)+' · '+date(t).slice(11,16);
    const day=t=>date(t).slice(0,10), fechaLarga=d=>d.split('-').reverse().join('/');
    const color=(k,txt=names[k])=>'<span style="color:'+colors[k]+'">'+txt+'</span>';
    const dot=k=>'<i class="satDot" style="--level:'+colors[k]+'"></i>';
    const tabButtons=[...$('satTabs').children], panels=['satMonitor','satHistory'];
    const AHORA=24, VENTANA=73;
    let index=0,view=0,variable=0,cursor=AHORA,now=0,opened=false,failed=false,noticeIndex=0,lastKey='',datos=null,periodo=0;
    let replay=null,playTimer=0;
    const log=[];
    const sites=routeData.map((r,i)=>{
      const total=r.ab.reduce((a,b)=>a+b,0), alta=r.ab.reduce((s,a,b)=>s+a*NUCLEO.altitud(r.zb[b]),0)/total;
      return {r,i,alta,lista:[r.salida,...r.cruces.map(c=>c.t)],areas:[r.t.A[r.salida],...r.cruces.map(c=>c.a)],filas:[],current:4,peak:4,high:4};
    });
    const rank=(b,x,j)=>b.limits[j].filter(t=>x+1e-9>=t).length;

    // Umbrales de caudal de cada cuenca. El propio modelo dice qué caudal dan las lluvias de 35, 60 y 105 mm en 24 h:
    // así lluvia y caudal avisan con la misma frecuencia. Si el cauce se llena o desborda medio metro antes, manda eso.
    const tipo=tormenta(2), sumaTipo=tipo.reduce((a,b)=>a+b,0);
    function umbralesCaudal(b,curvas) {
      const clave=JSON.stringify(par);
      if (b.clave===clave) return b.umbral;
      const {r}=b, s=r.salida, cap=curvas.cap[s];
      const Q=LLUVIA24.map(mm=>r.simular(tipo.map(v=>v*mm/sumaTipo),{par,humedad:.5,sub:4,grupo:new Int32Array(tipo.length),grupos:1,lista:[s],areas:[r.t.A[s]]}).max[0]);
      let j=curvas.nc+1;
      while (j<curvas.k-1 && curvas.h[s*curvas.k+j]-r.tirante[s]<.5) j++;
      const uno=Math.max(.1*cap,Math.min(cap,Q[0])), dos=Math.max(1.3*uno,Math.min(curvas.q[s*curvas.k+j],Q[1]));
      b.clave=clave;
      return b.umbral=[uno,dos,Math.max(1.3*dos,Q[2])];
    }
    // Nivel de cada hora: lluvia de 24 h, intensidad de 1 h y caudal en la salida. Los cruces se informan aparte.
    function evaluar(b,d,desde,hasta) {
      const {r}=b, P=porPunto(d), p=r.lluvia(P), n=d.n, m=hasta-desde+1, grupo=new Int32Array(n).fill(-1), curvas=r.hidraulica(par);
      for (let h=Math.max(0,desde);h<=Math.min(n-1,hasta);h++) grupo[h]=h-desde;
      const s=r.simular(p,{par,humedad:humedadElegida ?? d.humedad ?? humedadSMAP?.w ?? .4,sub:4,grupo,grupos:m,lista:b.lista,areas:b.areas}), nl=b.lista.length, nc=nl-1;
      b.limits=[LLUVIA24.map(v=>v*b.alta),INTENSIDAD.map(v=>v*b.alta),umbralesCaudal(b,curvas)];
      const filas=[];
      for (let g=0;g<m;g++) {
        const h=desde+g, t=d.t0+h*hour;
        let ll=0, ok=h>=0&&h<n&&d.cubre[h]===1;
        for (let k=Math.max(0,h-23);k<=Math.min(n-1,h);k++) ll+=p[k];
        if (!ok) { filas.push({t,v:null,k:4}); continue; }
        const q=s.max[g*nl], e=r.nivel(r.salida,q,par).e, estados=new Uint8Array(nc);
        let n3=0,n4=0;
        for (let c=0;c<nc;c++) { const x=NUCLEO.cruce(r.cruces[c],s.max[g*nl+1+c],r,par); estados[c]=x.k; if (x.k>=3) n3++; if (x.k===4) n4++; }
        const v=[ll*b.alta,p[h]*b.alta,q], ks=v.map((x,j)=>rank(b,x,j));
        filas.push({t,v,e,estados,n3,n4,ks,k:Math.max(...ks),qc:s.max.subarray(g*nl+1,(g+1)*nl)});
      }
      return filas;
    }
    const nCruces=n=>n+(n===1?' cruce':' cruces');
    function causas(b,x) {
      const o=[];
      const nombres=['lluvia de 24 h','intensidad','caudal'];
      x.ks.forEach((k,j)=>{ if (k===x.k) o.push(nombres[j]+' '+fmt(x.v[j])+' '+units[j]+' (umbral '+fmt(b.limits[j][x.k-1])+')'+(j===2&&x.e>=.05?', '+Math.round(x.e*100)+' cm sobre la orilla':'')); });
      const texto=o.join(' · ');
      return texto.charAt(0).toUpperCase()+texto.slice(1);
    }
    // Cruces donde el agua ya impide pasar. Se dice con cualquier nivel, también por debajo de vigilancia.
    const avisoCruces=x=>x?.n3 ? '<div style="color:#ffb27a">'+nCruces(x.n3)+' sin paso seguro'+(x.n4?', '+x.n4+' con desborde':'')+'.</div>' : '';
    function summarize(b) {
      b.window=b.filas.slice(0,VENTANA);
      b.current=b.window[AHORA]?.k ?? 4;
      b.future=b.window.slice(AHORA+1,AHORA+25);
      b.complete=b.future.length===24&&b.future.every(x=>x.v);
      b.peak=b.complete?0:4; b.first=null;
      for (const x of b.future) if (x.k>0&&x.k<4&&(b.peak===4||x.k>b.peak)) { b.peak=x.k; b.first=x; }
      b.high=Math.max(...[b.current,b.peak].filter(k=>k!==4),0);
      if (!b.high&&(b.current===4||!b.complete)) b.high=4;
    }
    let pendiente=0;
    function update(force=false) {
      const stamp=CLIMA.ahoraHora();
      if (!force&&now===stamp) return;
      cancelAnimationFrame(pendiente);
      pendiente=requestAnimationFrame(()=>evaluarTodo(stamp));
    }
    function evaluarTodo(stamp) {
      now=stamp;
      const v=CLIMA.vivo, fresco=v&&Date.now()-v.reloj<3*3600000;
      datos=null;
      if (fresco) { const t0=now-12*days, n=22*24+1; datos=CLIMA.mezclar(atlas.puntos,t0,n,{ifs:v.ifs,icon:v.icon}); datos.lista=atlas.puntos; }
      sites.forEach(b=>{ b.filas=datos?evaluar(b,datos,11*24,22*24):[]; if (!datos) evaluarLimites(b); summarize(b); });
      const high=sites.reduce((best,b)=>b.high<4?Math.max(best,b.high):best,-1), max=high<=0&&sites.some(b=>b.high===4)?4:high;
      $('satToggle').style.setProperty('--level',colors[max]);
      $('satToggle').title='Sistema de Alerta Temprana (SAT) · '+names[max]+' · preliminar, ahora y +24 h';
      const key=sites.map(b=>[b.current,b.peak,b.complete].join('/')).join(',');
      if (lastKey!==key) {
        const con=sites.filter(b=>b.high>0&&b.high<4).sort((a,c)=>c.high-a.high);
        if (con.length) {
          const linea=b=>b.r.basin.name+' · '+(b.current===b.high?'ahora':'pronóstico '+label(b.first.t))+' · '+names[b.high];
          noticeIndex=con[0].i;
          log.unshift({time:label(Date.now()/1000),text:con.slice(0,4).map(linea).join(' / ')+(con.length>4?' / y '+(con.length-4)+' más':''),max});
          log.length=Math.min(12,log.length);
          $('satMessage').innerHTML='<b>SAT · Estimación preliminar</b><br>'+con.slice(0,3).map(linea).join('<br>')+(con.length>3?'<br>y '+(con.length-3)+(con.length===4?' cuenca más':' cuencas más'):'')+'<br>Consultar monitor \u2192';
          $('satNotice').style.setProperty('--level',colors[max]);
        }
        $('satNotice').hidden=opened||!con.length;
        lastKey=key;
      }
      if (opened&&!replay) render();
    }
    function evaluarLimites(b) { b.limits=[LLUVIA24.map(v=>v*b.alta),INTENSIDAD.map(v=>v*b.alta),umbralesCaudal(b,b.r.hidraulica(par))]; }
    function request() { failed=false; refreshLiveWeather(true); consultarVivos(true); }

    const filaDe=b=>replay ? replay.filas[b.i][cursor] : b.window?.[cursor];
    const nivelMapa=b=>replay||cursor!==AHORA ? filaDe(b)?.k ?? 4 : b.high;
    function botones() {
      const orden=[...sites].sort((a,c)=>{ const x=replay?filaDe(a)?.k??4:a.high, y=replay?filaDe(c)?.k??4:c.high; return (y===4?-1:y)-(x===4?-1:x) || (a.r.basin.code<c.r.basin.code?-1:1); });
      const caja=$('satBasins'), arriba=caja.scrollTop;
      caja.innerHTML=orden.map(s=>{
        const x=filaDe(s), k=replay?x?.k??4:s.high;
        return '<button data-site="'+s.i+'" data-level="'+k+'" aria-pressed="'+(s.i===index)+'" style="--level:'+colors[k]+'"><b>'+dot(k)+s.r.basin.name+'</b>'+
          (replay ? color(k)+'<span>'+fmt(x?.v?.[2])+' m³/s</span>' : '<span>Ahora '+color(s.current)+'</span><span>+24 h '+color(s.peak)+(s.peak!==4&&!s.complete?'*':'')+'</span>')+'</button>';
      }).join('');
      caja.scrollTop=arriba;
    }
    function render() {
      const b=sites[index];
      botones();
      tabButtons.forEach((el,i)=>{ el.setAttribute('aria-pressed',String(view===i)); $(panels[i]).hidden=view!==i; });
      if (view===0) monitor(b); else historia(b);
      mapBuild();
    }
    const activeLevel=k=>k>=1&&k<=3;
    function tablaCruces(b,x) {
      const caja=$('satCruces'), {cruces}=b.r;
      if (!cruces.length) { caja.innerHTML='<p>La capa de vías críticas no tiene cruces en esta cuenca.</p>'; return; }
      if (!x?.v) { caja.innerHTML=''; return; }
      const filas=cruces.map((c,i)=>({c,i,...NUCLEO.cruce(c,x.qc[i],b.r,par)})).sort((p,q)=>q.k-p.k||q.q-p.q), cuenta=[0,1,2,3,4].map(k=>filas.filter(f=>f.k===k).length);
      caja.innerHTML='<h3>Cruces de vías con cauces</h3><p>'+[4,3,2,1,0].filter(k=>cuenta[k]).map(k=>'<span style="color:'+COLOR_ESTADO[k]+'">'+cuenta[k]+' '+ESTADOS[k].toLowerCase()+'</span>').join(' · ')+'</p>'+
        '<div class="satTabla"><table><thead><tr><th>Cruce</th><th>Estado</th><th>Calado</th><th>Caudal</th></tr></thead><tbody>'+filas.map(f=>'<tr data-cruce="'+f.i+'"><td><button type="button">'+f.c.id+'</button><small>'+f.c.tipo+'</small></td><td style="color:'+COLOR_ESTADO[f.k]+'">'+ESTADOS[f.k]+'</td><td>'+Math.round(f.h*100)+' cm</td><td>'+flowFormatter.format(f.q)+' m³/s</td></tr>').join('')+'</tbody></table></div>';
    }
    function monitor(b) {
      const rows=replay?replay.filas[index]:b.window, x=rows[cursor], sim=!!replay;
      $('satSync').hidden=$('satInbox').hidden=sim;
      $('satNow').textContent=sim?'Pico':'Ahora';
      $('satCursor').max=Math.max(0,rows.length-1);
      if (sim) {
        const estados=sites.map(s=>replay.filas[s.i][cursor].k), n=estados.filter(activeLevel).length, peor=Math.max(0,...estados.filter(activeLevel)), k=x.k;
        $('satRunLabel').textContent='SIMULACIÓN · '+replay.nombre+' · '+replay.hora(cursor);
        $('satTime').textContent=replay.diseno?'Lluvia de diseño, igual en toda la isla':'Hora de Galápagos';
        $('satSimFlag').textContent='SIMULACIÓN · '+n+' de '+sites.length+' cuencas sobre umbrales';
        $('satSimFlag').style.setProperty('--level',colors[peor]);
        $('satAlert').style.setProperty('--level',colors[k]);
        $('satAlert').innerHTML='<strong>'+b.r.basin.name+' · '+names[k]+'</strong><div>'+(activeLevel(k)?causas(b,x):k===4?'Faltan datos para esta hora.':'Indicadores por debajo de vigilancia.')+'</div>'+avisoCruces(x)+'<div>Simulación. No genera avisos.</div>';
      } else {
        const k=b.high, cur=b.window[AHORA], prev=b.first, esPrev=prev&&k!==4&&k!==0&&b.current!==k;
        $('satSync').disabled=weatherLoading;
        $('satTime').textContent=datos ? 'Lluvia combinada · '+label(now)+' · Galápagos (UTC\u22126)' : 'Sin conexión con los datos en vivo. La simulación sí funciona.';
        $('satAlert').style.setProperty('--level',colors[k]);
        $('satAlert').innerHTML='<strong>'+b.r.basin.name+' · '+names[k]+(esPrev?' · pronóstico '+label(prev.t):k===4?'':k?' · ahora':'')+'</strong>'+
          (activeLevel(k)?'<div>'+causas(b,esPrev?prev:cur)+'</div>':'')+avisoCruces(esPrev?prev:cur)+'<div>'+actions[k]+'</div>'+(prev?'<button id="satJump">Ver pronóstico · '+label(prev.t)+' \u203a</button>':'')+(!b.complete||b.current===4?'<div>Cobertura incompleta.</div>':'');
        if (prev) $('satJump').onclick=()=>{ cursor=b.window.indexOf(prev); variable=prev.ks.indexOf(b.peak); render(); $('satCursor').scrollIntoView({block:'nearest'}); };
      }
      $('satValues').innerHTML=fields.map((f,j)=>{
        const lista=(sim?rows:b.future).filter(r=>r.v).map(r=>r.v[j]);
        return '<button data-var="'+j+'" aria-pressed="'+(j===variable)+'"><span>'+f+'</span><b>'+fmt(x?.v?.[j],j===2?2:1)+'</b><span>'+units[j]+(sim||cursor!==AHORA?' · esta hora':' · ahora')+'</span><span>Máx. '+(lista.length?fmt(Math.max(...lista),j===2?2:1):'\u2014')+(sim?'':' en 24 h')+'</span></button>';
      }).join('');
      $('satChartTitle').textContent=fields[variable]+' · '+units[variable];
      $('satLegend').innerHTML=sim?replay.etiqueta:'\u221224 h · '+color(0,'Ahora')+' · +48 h';
      $('satBands').innerHTML=b.limits[variable].map((v,i)=>color(i+1,names[i+1]+' \u2265 '+fmt(v))).join(' ');
      const pico=rows.reduce((m,r)=>r.v&&(!m||r.v[2]>m.v[2])?r:m,null);
      $('satQuality').textContent=(weatherLoading&&!sim?'Actualizando\u2026 ':failed&&!datos&&!sim?'No hay conexión con los datos meteorológicos. ':'')+
        (sim ? (pico?'Caudal máximo de '+fmt(pico.v[2])+' m³/s ('+replay.hora(rows.indexOf(pico))+'). ':'')+'Todas las cuencas se calculan con sus propias pendientes, suelos y cauces.' :
          datos ? 'Lluvia de '+(nombreOrigen(datos.origen.slice(datos.n-10*24-24,datos.n-10*24).reduce((t,o)=>t|o,0)).replace('estaciones','estaciones locales')||'modelos')+' en las últimas 24 h y pronóstico IFS + ICON. Valores modelados.' : 'Sin datos vigentes.');
      $('satInbox').innerHTML='<h3>Avisos preventivos · sesión</h3>'+(log.length?log.map(e=>'<p>'+color(e.max,e.time)+' · '+e.text+'</p>').join(''):'<p>Sin avisos registrados en esta sesión.</p>')+
        '<p>Los avisos aparecen en este visor mientras está abierto. El SAT no recibe ni emite alertas oficiales.</p>';
      plot(b,rows,cursor,variable);
      tablaCruces(b,x);
    }
    function plot(b,rows,pos,j) {
      const holder=$('satPlot'), slider=$('satCursor'), reading=$('satReading'), valid=rows.filter(r=>r.v), sim=!!replay, N=rows.length;
      slider.disabled=!valid.length; slider.value=pos;
      if (!valid.length) { holder.innerHTML='<p>Serie horaria no disponible.</p>'; reading.textContent='Sin lectura'; return; }
      const alto=Math.max(...valid.map(r=>r.v[j])), max=Math.max(alto,...b.limits[j].filter(v=>v<=Math.max(alto*2.2,b.limits[j][0]*1.2)))*1.1;
      const X=i=>38+i*348/Math.max(1,N-1), Y=v=>124-112*v/max;
      let svg='<svg viewBox="0 0 410 148" role="img" aria-label="'+fields[j]+' en '+units[j]+'"><g font-size="11">';
      rows.forEach((r,i)=>{ if (r.k===3) svg+='<rect x="'+(X(i)-174/(N-1||1))+'" width="'+(348/(N-1||1))+'" y="5" height="119" fill="#ff566d" opacity=".2"/>'; });
      if (!sim) svg+='<rect x="'+X(AHORA)+'" y="5" width="'+(386-X(AHORA))+'" height="119" fill="#69dcc5" opacity=".08"/><text x="'+(X(AHORA)+8)+'" y="15">Pronóstico</text>';
      for (let i=0;i<=4;i++) {
        const v=i*max/4,y=Y(v), a=Math.round(i*(N-1)/4);
        svg+='<path stroke="#88aeb63d" d="M38 '+y+'H386"/><text x="32" y="'+(y+4)+'" text-anchor="end">'+fmt(v,max<2?2:max<12?1:0)+'</text>';
        svg+='<text x="'+X(a)+'" y="141" text-anchor="middle">'+(sim?replay.corta(a):['\u221224 h','\u22126 h','+12 h','+30 h','+48 h'][i])+'</text>';
      }
      b.limits[j].forEach((v,i)=>{ if (v<=max) svg+='<path stroke="'+colors[i+1]+'" stroke-dasharray="4 4" opacity=".93" d="M38 '+Y(v)+'H386"/>'; });
      if (!sim) svg+='<path d="M'+X(AHORA)+' 6V124" stroke="#8befe1" opacity=".6"/>';
      const nivel=r=>rank(b,r.v[j],j);
      rows.forEach((r,i)=>{
        if (!r.v) return;
        const x=X(i),y=Y(r.v[j]),c=colors[nivel(r)];
        if (rows[i-1]?.v) svg+='<path stroke="'+c+'" stroke-width="2.3" d="M'+X(i-1)+' '+Y(rows[i-1].v[j])+'L'+x+' '+y+'"/>';
        svg+='<circle cx="'+x+'" cy="'+y+'" r="1.4" fill="'+c+'"/>';
      });
      const row=rows[pos];
      svg+='<path d="M'+X(pos)+' 5V124" stroke="white"/>';
      if (row?.v) svg+='<circle r="4" fill="#163743" stroke="white" stroke-width="2" cx="'+X(pos)+'" cy="'+Y(row.v[j])+'"/>';
      holder.innerHTML=svg+'</g></svg>';
      reading.innerHTML='<b>'+(sim?replay.hora(pos):label(row.t))+'</b> · '+(row.v?fmt(row.v[j],2)+' '+units[j]+' · '+color(row.k):names[4]);
    }

    // ---------------------------------------------------------------- simulación en todas las cuencas
    function stopReplay() {
      pedido++; $('satHistAviso').textContent='';
      const previo=replay;
      clearInterval(playTimer); playTimer=0; replay=null; cursor=AHORA;
      $('satSimFlag').hidden=$('satRunLabel').hidden=$('satReplay').hidden=true;
      $('satDemo').textContent='\u25b7 Simular';
      $('satDemo').setAttribute('aria-pressed','false');
      if (previo) { offset(); riverOverview(); }
    }
    function startReplay(e) {
      pedido++;
      clearInterval(playTimer);
      const {datos:d,desde}=e, hasta=d.n-1, filas=sites.map(b=>evaluar(b,{...d,humedad:e.humedad ?? d.humedad},desde,hasta));
      const total=filas[0].map((_,i)=>filas.reduce((s,f)=>s+(f[i].v?f[i].v[2]:0),0)), pico=total.indexOf(Math.max(...total));
      replay={filas,nombre:e.nombre,diseno:e.diseno,pico,etiqueta:e.diseno?'Horas desde el inicio':fechaLarga(day(filas[0][0].t))+' \u2013 '+fechaLarga(day(filas[0].at(-1).t)),
        hora:i=>e.diseno?'hora '+(i+1):label(filas[0][i].t),corta:i=>e.diseno?'h '+(i+1):date(filas[0][i].t).slice(8,10)+'/'+date(filas[0][i].t).slice(11,13)+'h'};
      view=0; variable=2; cursor=reducedMotion.matches?pico:Math.max(0,pico-10);
      $('satDemo').textContent='Salir de la simulación';
      $('satDemo').setAttribute('aria-pressed','true');
      $('satReplay').hidden=$('satSimFlag').hidden=$('satRunLabel').hidden=false;
      reproducir(pico);
      render(); panel.scrollTop=0; offset(); fitReplay();
    }
    function reproducir(hasta) {
      clearInterval(playTimer);
      if (cursor<hasta) playTimer=setInterval(()=>{ cursor++; if (cursor>=hasta) { clearInterval(playTimer); playTimer=0; } render(); },650);
    }
    let pedido=0; // cambiar de vista o pedir otro día anula la descarga en curso
    async function simularFecha(dia) {
      const mio=++pedido;
      const t=Date.parse(dia+'T06:00:00Z')/1000, aviso=$('satHistAviso');
      aviso.textContent='Preparando la lluvia del '+fechaLarga(dia)+'\u2026';
      try {
        const ini=t-14*days, s=await CLIMA.serie(ini,t+2.5*days,{});
        if (t>Date.UTC(2020,0,1)/1000) await Promise.race([CLIMA.lluviaSatelite(t-12*hour,t+1.5*days),new Promise(r=>setTimeout(r,15000))]);
        const d=s.armar();
        d.lista=atlas.puntos;
        const h=await CLIMA.humedadSuelo(ini);
        if (mio!==pedido) return;
        aviso.textContent='';
        startReplay({nombre:fechaLarga(dia),datos:d,desde:14*24-24,humedad:h?.w});
      } catch (e) { console.warn(e); if (mio===pedido) aviso.textContent='No se pudo descargar la lluvia de ese día. Revisa la conexión.'; }
    }

    // ---------------------------------------------------------------- historial medido, pronóstico y climatología
    const propias=CLIMA.red.filter(e=>e.isla===cfg.clave&&e.diario), series=propias.length?propias:atlas.comunes.modelo.filter(e=>e.isla===cfg.clave), ayora=CLIMA.red.find(e=>e.id==='ayora');
    let episodios=null;
    function todosLosEpisodios() {
      if (episodios) return episodios;
      const m=new Map();
      for (const e of series) for (let i=0;i<e.diario.length;i++) {
        const v=e.diario[i];
        if (v===65535) continue;
        const s=v/10/NUCLEO.altitud(e.alt);
        if (s<LLUVIA24[0]) continue;
        const d=e.t0+i*days, x=m.get(d);
        if (!x||s>x.s) m.set(d,{d,s,mm:v/10,e});
      }
      episodios=[...m.values()].map(x=>({...x,k:LLUVIA24.filter(u=>x.s>=u).length})).sort((a,b)=>b.d-a.d);
      const anos=[...new Set(episodios.map(x=>new Date(x.d*1000).getUTCFullYear()))];
      $('satYear').replaceChildren(new Option('Todos los años','all'),...anos.map(a=>new Option(a,a)));
      $('satYear').value=anos[0];
      return episodios;
    }
    function historia(b) {
      $('satRange').hidden=periodo!==0; $('satList').hidden=periodo===2; $('satAnnual').hidden=periodo!==2;
      if (periodo===2) { anual(); return; }
      if (periodo===1) { pronostico(b); return; }
      const lista=todosLosEpisodios(), y=$('satYear').value, sel=lista.filter(x=>y==='all'||new Date(x.d*1000).getUTCFullYear()===+y);
      $('satCount').textContent=sel.length+(sel.length===1?' día':' días');
      const medido=propias.length>0;
      $('satCoverage').textContent=(medido?'Lluvia diaria medida en '+propias.map(e=>e.nombre).join(', ')+'. ':'No hay pluviómetros con datos abiertos en esta isla. Días según el modelo ECMWF IFS desde 2021. ')+'Se listan los días con al menos '+LLUVIA24[0]+' mm llevados al nivel del mar. Pulsa uno para simularlo.';
      $('satList').innerHTML=sel.slice(0,400).map(x=>'<button class="satItem" data-dia="'+new Date(x.d*1000).toISOString().slice(0,10)+'"><b>'+fechaLarga(new Date(x.d*1000).toISOString().slice(0,10))+'<em>'+x.e.nombre+'</em></b><span>'+fmt(x.mm)+' mm</span>'+color(x.k)+' \u203a</button>').join('')||'<p>Ningún día alcanzó los umbrales en este periodo.</p>';
    }
    let probable=null;
    function pronostico(b) {
      const futuras=b.filas.slice(AHORA+1), eps=[];
      let e=null;
      for (const x of futuras) { if (!activeLevel(x.k)) { e=null; continue; } if (!e) { e={ini:x.t,fin:x.t,peor:x}; eps.push(e); } e.fin=x.t; if (x.k>e.peor.k||(x.k===e.peor.k&&x.v[2]>e.peor.v[2])) e.peor=x; }
      $('satCoverage').textContent=datos?b.r.basin.name+' · próximos 10 días con IFS + ICON. La incertidumbre crece con el plazo.':'Sin pronóstico disponible.';
      $('satList').innerHTML='<div id="satProb"></div>'+(eps.map(x=>'<div class="satItem"><b>'+label(x.ini)+'<em>'+((x.fin-x.ini)/hour+1)+' h</em></b><span>'+causas(b,x.peor)+'</span>'+color(x.peor.k)+'</div>').join('')||(datos?'<p>El pronóstico no alcanza ningún umbral en esta cuenca.</p>':''));
      probabilidad(b);
    }
    // Probabilidad con los 51 miembros del ensamble del ECMWF, escalados al total de la lluvia combinada
    async function probabilidad(b) {
      const caja=$('satProb'), id=b.i+'|'+now;
      if (!datos||!caja) return;
      const dibujar=r=>{ $('satProb').innerHTML='<h3>Probabilidad en los próximos 5 días</h3><table><tbody>'+r.map(([t,p,k])=>'<tr><td>'+t+'</td><td><span class="satBarra" style="--level:'+colors[k]+';--w:'+Math.round(p*100)+'%"></span></td><td>'+Math.round(p*100)+' %</td></tr>').join('')+'</tbody></table><p>51 escenarios del ensamble ECMWF.</p>'; };
      if (probable?.id===id) { dibujar(probable.r); return; }
      caja.innerHTML='<p>Consultando el ensamble del ECMWF\u2026</p>';
      try {
        const punto=atlas.puntos[b.r.pm.reduce((m,x)=>x[1]>m[1]?x:m)[0]], en=await CLIMA.ensamble(punto), base=b.r.lluvia(porPunto(datos)), i0=Math.round((now-datos.t0)/hour)+1, H=Math.min(118,datos.n-i0);
        const donde=new Map(en.t.map((t,i)=>[t,i])), miembros=en.m.map(m=>Array.from({length:H},(_,h)=>m[donde.get(now+(h+1)*hour)] || 0));
        const total=miembros.reduce((s,m)=>s+m.reduce((a,x)=>a+x,0),0)/miembros.length;
        let meta=0;
        for (let h=0;h<H;h++) meta+=base[i0+h];
        const f=total>.5?Math.min(4,Math.max(.6,meta/total)):1, cuenta=[0,0,0,0], cap=b.limits[2][1];
        for (const m of miembros) {
          const p=base.slice(0,i0+H);
          for (let h=0;h<H;h++) p[i0+h]=m[h]*f;
          let suma=0,mx=0;
          for (let h=i0-23;h<i0+H;h++) { suma+=p[h]; if (h>=i0-23+24) suma-=p[h-24]; if (h>=i0) mx=Math.max(mx,suma); }
          LLUVIA24.forEach((u,j)=>{ if (mx>=u) cuenta[j]++; });
          const g=new Int32Array(p.length).fill(-1);
          g.fill(0,i0);
          const s=b.r.simular(p,{par,humedad:humedadElegida ?? humedadSMAP?.w ?? .4,sub:4,grupo:g,grupos:1,lista:[b.r.salida]});
          if (s.max[0]>=cap) cuenta[3]++;
        }
        const n=miembros.length, r=[['Vigilancia por lluvia (24 h)',cuenta[0]/n,1],['Atención por lluvia (24 h)',cuenta[1]/n,2],['Alerta alta por lluvia (24 h)',cuenta[2]/n,3],['El cauce principal se llena',cuenta[3]/n,2]];
        probable={id,r};
        if (opened&&view===1&&periodo===1&&sites[index]===b) dibujar(r);
      } catch (e) { console.warn(e); if ($('satProb')) $('satProb').innerHTML='<p>Sin datos del ensamble en este momento.</p>'; }
    }
    // Frecuencia mensual medida en Puerto Ayora desde 1965
    function anual() {
      const nino=[1965,1972,1982,1987,1991,1997,2015,2023], meses=['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'], tabla=new Map();
      for (let i=0;i<ayora.diario.length;i++) {
        const d=new Date((ayora.t0+i*days)*1000), id=d.getUTCFullYear()*12+d.getUTCMonth(), v=ayora.diario[i];
        if (v===65535) continue;
        const x=tabla.get(id)||{n:0,mx:0}; x.n++; x.mx=Math.max(x.mx,v/10); tabla.set(id,x);
      }
      const hoy=new Date(date(Date.now()/1000)), primero=hoy.getUTCMonth();
      const veces=(m,filtro)=>{ let n=0; const c=[0,0,0]; for (const [id,x] of tabla) { if (id%12!==m||x.n<20||!filtro(id)) continue; n++; LLUVIA24.forEach((u,j)=>{ if (x.mx>=u) c[j]++; }); } return n?c.map((v,j)=>color(j+1,Math.round(100*v/n)+' %')).join(' / '):'\u2014'; };
      const temporada=id=>{ const a=Math.floor(id/12), m=id%12; return nino.includes(m>=6?a:a-1); };
      let t='<table><thead><tr><th>Mes</th><th>Todos los años<br>V / A / Alta</th><th>El Niño fuerte<br>V / A / Alta</th></tr></thead><tbody>';
      for (let i=0;i<12;i++) { const m=(primero+i)%12; t+='<tr><td>'+meses[m]+'</td><td>'+veces(m,()=>true)+'</td><td>'+veces(m,temporada)+'</td></tr>'; }
      $('satCoverage').textContent='Puerto Ayora, 1965\u20132026: porcentaje de años en que al menos un día del mes alcanzó cada umbral.';
      $('satAnnual').innerHTML='<h3>Qué esperar en los próximos 12 meses</h3>'+t+'</tbody></table><p>Umbrales de lluvia diaria: '+LLUVIA24.map((u,j)=>color(j+1,u+' mm')).join(' / ')+' a nivel del mar. Temporadas con El Niño fuerte: '+nino.map(a=>a+'-'+String(a+1).slice(2)).join(', ')+'. Sirve para planificar; no anuncia un episodio concreto.</p>';
    }

    // ---------------------------------------------------------------- mapa
    const ink=$('satMap'),vec=new T.Vector3();
    let paths=[],marks=[],puntos=[],lastMatrix='';
    function fitReplay() {
      if (!opened||!replay) return;
      updateFollow(false);
      const compact=innerWidth<=850, roomX=Math.max(120,innerWidth-(compact?0:panel.offsetWidth+54)-66), roomY=Math.max(90,innerHeight-(compact?panel.getBoundingClientRect().bottom+82:205));
      const points=sites.flatMap(b=>b.r.rings[0]).map(([x,z])=>new T.Vector3(x/1000,landHeight(x/1000,z/1000),z/1000));
      const dir=new T.Vector3(0,1.6,1).normalize(),up=new T.Vector3(0,dir.z,-dir.y), target=new T.Box3().setFromPoints(points).getCenter(new T.Vector3()), focal=innerHeight/(2*Math.tan(camera.fov*Math.PI/360));
      let distance=1;
      for (const p of points) { p.sub(target); distance=Math.max(distance,p.dot(dir)+Math.max(Math.abs(p.x)*2/roomX,Math.abs(p.dot(up))*2/roomY)*focal); }
      fly={start:performance.now(),from:camera.position.clone(),oldTarget:controls.target.clone(),target,to:target.clone().addScaledVector(dir,Math.min(controls.maxDistance,Math.max(.85,distance*1.025)))};
    }
    function mapBuild() {
      if (!opened) return;
      lastMatrix=''; paths=[]; marks=[]; puntos=[];
      const orden=[...sites].sort((a,c)=>(a.i===index)-(c.i===index));
      ink.innerHTML=orden.map(b=>{
        const k=nivelMapa(b), x=filaDe(b), sel=b.i===index, act=activeLevel(k), lleno=x?.v?Math.min(1,x.v[2]/b.limits[2][1]):0;
        return '<g data-basin="'+b.i+'" stroke-linejoin="round" fill="none" opacity="'+(sel||act?1:.62)+'">'+b.r.rings.map(()=>'<path stroke="#07242e" stroke-width="'+(sel?5:3.4)+'"/><path stroke="'+colors[k]+'" stroke-width="'+(sel?3:1.8)+'" fill="'+colors[k]+'"/>').join('')+
          '<path stroke="#05344b" stroke-width="'+(sel?4.6:3)+'"/><path stroke="'+(lleno>=1?'#7fd0ff':'#65eaff')+'" stroke-width="'+(sel?2.8:1.6)+'" opacity="'+(.35+.65*lleno)+'"/>'+(lleno>.05?'<path class="satPulse" stroke="#fff" stroke-width="'+(1.4+lleno*1.5)+'" stroke-dasharray="4 16" style="animation-duration:'+(1.9-1.5*lleno)+'s"/>':'')+'</g>';
      }).join('')+(()=>{ const b=sites[index], x=filaDe(b); return b.r.cruces.map((c,i)=>'<circle data-punto="'+i+'" r="'+((x?.estados?.[i]||0)>2?5.5:4)+'" fill="'+COLOR_ESTADO[x?.estados?.[i]||0]+'" stroke="#07242e" stroke-width="1.6"/>').join(''); })()+
        orden.map(b=>{ const k=nivelMapa(b), sel=b.i===index; return '<g data-pick="'+b.i+'" style="pointer-events:all;cursor:pointer" font-size="11" font-weight="bold"><title>'+b.r.basin.name+' · '+names[k]+'</title><rect x="-22" y="-10" width="44" height="20" rx="7" stroke="'+(sel?'#fff':colors[k])+'" stroke-width="'+(sel?2:1)+'" fill="#082430"/><circle cx="-13" r="3.6" fill="'+colors[k]+'"/><text x="5" y="4" text-anchor="middle" fill="#ecf8fa">'+b.r.basin.code+'</text></g>'; }).join('');
      for (const b of orden) {
        const g=ink.querySelector('[data-basin="'+b.i+'"]'), n=[...g.children], act=activeLevel(nivelMapa(b));
        b.r.rings.forEach((ring,j)=>paths.push({list:ring,edge:true,nodes:[n[2*j],n[2*j+1]],alpha:act?'.3':b.i===index?'.12':'.05'}));
        paths.push({list:b.r.path,edge:false,nodes:n.slice(2*b.r.rings.length)});
        marks.push({el:ink.querySelector('[data-pick="'+b.i+'"]'),point:b.r.path[Math.floor(b.r.path.length*.52)]});
      }
      const cr=sites[index].r.cruces;
      ink.querySelectorAll('[data-punto]').forEach((el,i)=>puntos.push({el,point:[cr[i].x,cr[i].z]}));
    }
    function layout() {
      if (!opened) return;
      const matrix=camera.matrixWorld.elements.join(',')+','+camera.projectionMatrix.elements.join(',')+','+exaggeration;
      if (matrix===lastMatrix) return;
      lastMatrix=matrix;
      function project([mx,mz]) {
        const x=mx/1000,z=mz/1000;
        vec.set(x,landHeight(x,z)+.005,z).project(camera);
        if (vec.z>1||vec.z< -1) return null;
        return [Math.round((vec.x+1)*innerWidth/2),Math.round((1-vec.y)*innerHeight/2)];
      }
      for (const {list,edge,nodes,alpha} of paths) {
        let d='',pen=false,cut=false;
        for (const item of list) {
          const p=project(item);
          if (!p) { pen=false; cut=true; continue; }
          d+=(pen?'L':'M')+p.join(','); pen=true;
        }
        nodes.forEach(el=>{ el.setAttribute('d',d+(edge&&!cut?'Z':'')); if (edge) el.setAttribute('fill-opacity',cut?'0':alpha); });
      }
      const usados=[];
      for (const {point,el} of [...marks].reverse()) {
        const p=project(point), choca=p&&usados.some(q=>Math.abs(q[0]-p[0])<40&&Math.abs(q[1]-p[1])<19);
        el.style.display=p&&!choca?'':'none';
        if (p&&!choca) { usados.push(p); el.setAttribute('transform','translate('+p.join(',')+')'); }
      }
      for (const {point,el} of puntos) { const p=project(point); el.style.display=p?'':'none'; if (p) { el.setAttribute('cx',p[0]); el.setAttribute('cy',p[1]); } }
    }
    function offset() {
      if (!opened) return;
      const small=innerWidth<=850;
      camera.setViewOffset(innerWidth,innerHeight,small?0:(panel.offsetWidth+22)/2,small?-panel.getBoundingClientRect().bottom/2+(replay?29:0):replay?-32:0,innerWidth,innerHeight);
      lastMatrix='';
    }
    new ResizeObserver(offset).observe(panel);
    window.addEventListener('resize',()=>{ offset(); if (opened&&replay) fitReplay(); });
    function choose(i) {
      const previousFly=fly;
      index=i;
      if (!replay) cursor=AHORA;
      if (route!==sites[i].r) {
        $('basinSelect').value=i; $('basinSelect').dispatchEvent(new Event('change'));
      } else if (!replay) riverOverview();
      if (replay) fly=previousFly;
      render(); panel.scrollTop=0;
    }
    function show(on) {
      if (on===opened) return;
      stopReplay(); opened=on;
      document.body.classList.toggle('sat-open',on);
      hydroGroup.visible=!on; ink.hidden=!on; ink.style.display=on?'block':'none';
      if (on) {
        ink.removeAttribute('hidden');
        $('satNotice').hidden=true;
        setTour(false); transition=null; updatePlay(false);
        index=Math.max(0,routeData.indexOf(route)); view=0; cursor=AHORA;
        if (now!==CLIMA.ahoraHora()) evaluarTodo(CLIMA.ahoraHora());
        render(); panel.scrollTop=0; offset(); riverOverview();
        if (!CLIMA.vivo&&!weatherLoading) request();
      } else {
        camera.clearViewOffset(); ink.innerHTML=''; paths=[]; marks=[]; puntos=[];
      }
    }
    $('satBasins').onclick=e=>{ const el=e.target.closest('[data-site]'); if (el) choose(+el.dataset.site); };
    $('satCruces').onclick=e=>{
      const el=e.target.closest('[data-cruce]');
      if (!el) return;
      const c=sites[index].r.cruces[+el.dataset.cruce];
      volarA(c.x/1000,c.z/1000,2.2);
    };
    tabButtons.forEach((el,i)=>el.onclick=()=>{ pedido++; $('satHistAviso').textContent='';
      if (i===1) stopReplay();
      view=i; render(); panel.scrollTop=0;
      if (replay) fitReplay(); else riverOverview();
    });
    ink.onclick=e=>{ const area=e.target.closest('[data-pick]'); if (area) choose(+area.dataset.pick); };
    $('satValues').onclick=e=>{ const el=e.target.closest('[data-var]'); if (el) { variable=+el.dataset.var; monitor(sites[index]); } };
    $('satCursor').oninput=e=>{ clearInterval(playTimer); playTimer=0; cursor=+e.target.value; render(); };
    $('satPlot').onclick=e=>{
      const svg=e.target.closest('svg');
      if (!svg) return;
      const rect=svg.getBoundingClientRect(), s=$('satCursor');
      s.value=Math.round((((e.clientX-rect.left)/rect.width)*410-38)*s.max/348); s.dispatchEvent(new Event('input'));
    };
    $('satNow').onclick=()=>{ clearInterval(playTimer); cursor=replay?replay.pico:AHORA; render(); };
    $('satYear').onchange=()=>historia(sites[index]);
    $('satList').onclick=e=>{ const el=e.target.closest('[data-dia]'); if (el) simularFecha(el.dataset.dia); };
    $('satDemo').onclick=()=>{ if (replay) { stopReplay(); render(); } else startReplay(escenario($('satEscenario').value)); };
    $('satEscenario').onchange=()=>{ if (replay) startReplay(escenario($('satEscenario').value)); };
    $('satReplay').onclick=()=>{ if (replay) { cursor=0; reproducir(replay.filas[0].length-1); } };
    const periods=Array.from($('satPeriods').children);
    periods.forEach((button,i)=>button.onclick=()=>{
      pedido++; $('satHistAviso').textContent='';
      periodo=i; periods.forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
      historia(sites[index]); panel.scrollTop=0;
    });
    $('satSync').onclick=request;
    $('satClose').onclick=()=>{ openToolPanel(null); $('satToggle').focus(); };
    $('satDismiss').onclick=()=>$('satNotice').hidden=true;
    $('satMessage').onclick=()=>{ openToolPanel('satPanel'); choose(noticeIndex); };
    window.addEventListener('keydown',e=>{ if (opened&&!attributeDialog.open&&e.key==='Escape') $('satClose').click(); });
    setInterval(()=>update(),60000);
    document.addEventListener('visibilitychange',()=>{ if (!document.hidden) { update(); consultarVivos(); } });
    return {get open(){ return opened; },show,layout,update,fail(){ failed=true; },ok(){ failed=false; },sites,startReplay,simularFecha,get replay(){ return replay; }};
  })();
  const chartLayout = new ResizeObserver(drawWeatherChart);
  chartLayout.observe(weatherChart);
  if (matchMedia('(max-width: 530px)').matches) openToolPanel(null);
  selectRoute(cfg.inicial);
  $('basinSelect').value=cfg.inicial;
  if(matchMedia('(min-width: 1000px) and (min-height: 720px)').matches) openToolPanel('inunPanel'); volarA(-4.20,13.78,1.5); selectorLluvia.value='T100'; $('runoffToggle').checked=$('crucesToggle').checked=false; // abre con la tormenta de 100 años; las flechas de escurrimiento y los cruces, que tapan lo construido, se encienden en «Gráficos»
  refreshLiveWeather();
  consultarVivos();
  // La isla que está a la vista se actualiza sola cada 15 minutos; las ocultas esperan a mostrarse
  let ultimaCarga=performance.now();
  function alDia() {
    if (oculta()) return;
    consultarVivos();
    if (performance.now()-ultimaCarga<14.5*60000) return;
    ultimaCarga=performance.now();
    if (selectorLluvia.value==='vivo' && !weatherDate.value) refreshLiveWeather(true);
    else CLIMA.modelosVivos().then(()=>sat.update(true)).catch(()=>sat.update(true));
  }
  window.setInterval(alDia,60000);
  window.addEventListener('resize',alDia);


  // ================================================================ quien recorre la isla: persona, bicicleta y camioneta
  // Modelos propios guardados en FIGURAS_DATOS. La persona camina y corre con apoyo real del pie (no patina), pedalea y lleva casco en bicicleta;
  // las ruedas giran lo que avanzan, la dirección sigue al volante y la camioneta se inclina con el terreno, al frenar y en las curvas.
  const FIGURAS=(()=>{
    const G=Math.PI/180, V3=T.Vector3, M4=T.Matrix4, Q=T.Quaternion, lim=(v,a,b)=>Math.min(b,Math.max(a,v)), mez=(a,b,t)=>a+(b-a)*t, esc=(a,b,x)=>{ const t=lim((x-a)/(b-a),0,1); return t*t*(3-2*t); };
    const NH={persona:17,bici:7,auto:5}, grupo=new T.Group(), M={}; grupo.visible=false; scene.add(grupo); let datos=null;
    const HU=Object.fromEntries(Object.entries(NH).map(([k,n])=>[k,{value:Array.from({length:n},()=>new M4())}]));
    function geometria(d,ruedas) {
      const n=d.nv, p=new Float32Array(n*3), no=new Float32Array(n*3), c=new Float32Array(n*4), h=new Float32Array(n*3); for (let i=0;i<n;i++) { for (let k=0;k<3;k++) { p[i*3+k]=d.p[k*n+i]/10000; no[i*3+k]=(d.n[k*n+i]-128)/127; const q=d.c[k*n+i]/255; c[i*4+k]=q*q*2.25; } c[i*4+3]=(d.r[i]/254-.5)*2; h[i*3]=d.h[i]; h[i*3+1]=d.h[n+i]; h[i*3+2]=d.w[i]/255; }
      const ix=new Uint32Array(d.i.length); for (let i=0,s=0;i<ix.length;i++) ix[i]=s+=d.i[i];
      const L=[p,no,c,h].map(a=>Array.from(a)), I=Array.from(ix); if (ruedas) { // la rueda viene una sola vez: se copia a las otras tres, en espejo a la izquierda
        const mia=[]; for (let i=0;i<n;i++) if (h[i*3]===1) mia.push(i); const de=new Map(mia.map((v,i)=>[v,i])), tri=[]; for (let i=0;i<ix.length;i+=3) if (de.has(ix[i])) tri.push(de.get(ix[i]),de.get(ix[i+1]),de.get(ix[i+2]));
        for (const v of mia) { L[0][v*3]*=-1; L[1][v*3]*=-1; } for (const [hh,s] of [[2,1],[3,-1],[4,1]]) { const b=L[0].length/3; for (const v of mia) { L[0].push(p[v*3]*s,p[v*3+1],p[v*3+2]); L[1].push(no[v*3]*s,no[v*3+1],no[v*3+2]); L[2].push(c[v*4],c[v*4+1],c[v*4+2],c[v*4+3]); L[3].push(hh,hh,1); } for (const t of tri) I.push(b+t); } }
      const g=new T.BufferGeometry(); ['position','normal','aCo','aHu'].forEach((k,i)=>g.setAttribute(k,new T.Float32BufferAttribute(L[i],i===2?4:3))); g.setIndex(I); return g;
    }
    function prepara() { if (datos) return true; const D=window.FIGURAS_DATOS; if (!D) return false; datos={}; for (const k of Object.keys(NH)) { datos[k]=NUCLEO.abrir(D[k]); const m=M[k]=new T.Mesh(geometria(datos[k],k==='auto'),plano(k)); m.frustumCulled=false; m.renderOrder=.5; m.visible=false; m.layers.set(5); grupo.add(m); } window.FIGURAS_DATOS=null; J=Object.fromEntries(Object.entries(datos.persona.j).map(([k,v])=>[k,new V3(...v)])); B=datos.bici.j; return true; }
    const plano=k=>new T.ShaderMaterial({uniforms:{uHue:HU[k]},defines:{HUESOS:NH[k]},vertexShader:GLSL_REAL['figura.vert'],fragmentShader:GLSL_REAL['figuraPlana.frag'],side:T.DoubleSide});
    let J, B; // articulaciones de reposo (la derecha es x positiva)
    const lado=(v,s)=>new V3(v.x*s,v.y,v.z), q1=new Q(), q2=new Q(), e1=new T.Euler(), a1=new V3(), a2=new V3(), a3=new V3(), t1=new M4(), t2=new M4();
    // giro (grados) alrededor de un punto de reposo, encadenado al hueso padre
    const sobre=(sal,padre,c,rx,ry=0,rz=0)=>{ e1.set(rx*G,ry*G,rz*G,'YXZ'); t1.makeRotationFromEuler(e1); t1.setPosition(c.x,c.y,c.z); t2.makeTranslation(-c.x,-c.y,-c.z); sal.multiplyMatrices(t1,t2); if (padre) sal.premultiply(padre); return sal; };
    // hueso que va de A a B cuando en reposo iba de a0 a b0
    const tramo=(sal,A,Bp,a0,b0,gira=0)=>{ a1.subVectors(b0,a0).normalize(); a2.subVectors(Bp,A).normalize(); q1.setFromUnitVectors(a1,a2); if (gira) { q2.setFromAxisAngle(a2,gira*G); q1.premultiply(q2); } t1.makeRotationFromQuaternion(q1); t1.setPosition(A.x,A.y,A.z); t2.makeTranslation(-a0.x,-a0.y,-a0.z); return sal.multiplyMatrices(t1,t2); };
    // codo o rodilla: dónde queda la articulación del medio para llegar de S a W, doblando hacia «polo»
    const medio=(S,W,la,lb,polo)=>{ const d=new V3().subVectors(W,S), L=Math.min(d.length(),(la+lb)*.9985); d.normalize(); W.copy(S).addScaledVector(d,L); const c=(la*la+L*L-lb*lb)/(2*la*L), s=Math.sqrt(Math.max(0,1-c*c)), n=polo.clone().addScaledVector(d,-polo.dot(d)).normalize(); return new V3().copy(S).addScaledVector(d,la*c).addScaledVector(n,la*s); };
    const pt=(m,v)=>v.clone().applyMatrix4(m), CERO=new M4().makeScale(0,0,0), P0=new V3(0,0,-1);
    function pierna(h,b,s,tob,pie) { // tob: tobillo que se quiere; pie: inclinación (grados, + punta arriba)
      const c0=lado(J.cadera,s), r0=lado(J.rodilla,s), t0=lado(J.tobillo,s), S=pt(h[0],c0), W=tob, K=medio(S,W,c0.distanceTo(r0),r0.distanceTo(t0),a3.set(s*.10,0,-1).clone()); tramo(h[b],S,K,c0,r0); tramo(h[b+1],K,W,r0,t0); e1.set(pie*G,-s*5*G,0,'YXZ'); t1.makeRotationFromEuler(e1); t1.setPosition(W.x,W.y,W.z); t2.makeTranslation(-t0.x,-t0.y,-t0.z); h[b+2].multiplyMatrices(t1,t2);
    }
    // un ciclo de paso: apoyo recto hacia atrás a la velocidad del suelo y vuelo en arco; el tobillo rueda sobre el talón y la punta
    const TAL=.085, PUN=.112, ALT=.092, ATR=.016; function pisada(p,Z,ap,alza,off,ent) {
      const roda=(z,f)=>{ const c=Math.cos(f*G), s=Math.sin(f*G); return f<0 ? [z-PUN+(PUN+ATR)*c+ALT*s, ALT*c-(PUN+ATR)*s] : [z+TAL-(TAL-ATR)*c+ALT*s, ALT*c+(TAL-ATR)*s]; }; // [z, altura] del tobillo con el pie apoyado
      const zi=-Z*.425, zf=Z*.575; if (p<ap) { const u=p/ap, f=u<.13 ? ent*(1-u/.13) : u>.62 ? off*Math.pow((u-.62)/.38,1.6) : 0, [z,y]=roda(mez(zi,zf,u),f); return [z,y,f]; }
      const u=(p-ap)/(1-ap), [z0,y0]=roda(zf,off), [z1,y1]=roda(zi,ent), k=esc(0,1,u); return [mez(z0,z1,k*.86+u*.14),mez(y0,y1,u)+alza*Math.pow(Math.sin(Math.PI*Math.pow(u,.78)),1.25),mez(off,ent,esc(.05,.92,u))]; }
    const E={fase:0,ped:0,giro:0,rod:0,w:0,r:0,mir:0,inc:0,lat:0,pal:0,t:0};
    function camina(h,f,dt) {
      const v=f.v, w=E.w=E.w+(esc(.04,.55,v)-E.w)*Math.min(1,dt*9), r=E.r=E.r+(esc(2.3,3.1,v)-E.r)*Math.min(1,dt*5), S=mez(.80+.31*v,1.0+.40*v,r), ap=mez(.62,.36,r); E.fase=(E.fase+v*dt/S)%1; E.t+=dt; const p=E.fase, C=k=>Math.cos(2*Math.PI*k), Z=S*ap, br=Math.sin(E.t*1.7), pend=f.pend||0;
      const suelo=f.suelo, L=pisada(p,Z,ap,mez(.055,.20,r),mez(-52,-62,r),mez(17,6,r)), R=pisada((p+.5)%1,Z,ap,mez(.055,.20,r),mez(-52,-62,r),mez(17,6,r));
      const bote=mez(-.030+.022*C(2*(p-.31)),-.050-.034*C(2*(p-.18)),r)*w-(1-w)*.004-(f.cae||0)*.24, vai=.017*C(p-.31)*(1-r*.6)*w; const pies=[[L,-1],[R,1]].map(([q,s])=>{ const x=mez(.102,mez(.080,.066,r),w)*s, z=q[0]*w+.016*(1-w)+(1-w)*s*.012, y=mez(ALT,q[1],w), g=suelo ? suelo(x,z)*.92 : 0; return {t:new V3(x,y+lim(g,-.32,.32),z),f:q[2]*w,g}; });
      const base=Math.min(0,Math.min(pies[0].g,pies[1].g)*.80), incl=mez(-2.2,-9.5,r)*w-lim(pend*14,-6,8)*w; t1.makeTranslation(-vai,bote+base,0); const raiz=t1.clone(); sobre(h[0],raiz,J.pelvis,incl*.45,-5*C(p)*w,-2.2*C(p-.31)*w*(1-r)); sobre(h[1],h[0],J.torax,incl*.55+br*.35*(1-w),(10+5*r)*C(p)*w,1.8*C(p-.31)*w); E.mir+=(lim(f.mira||0,-58,58)-E.mir)*Math.min(1,dt*4); sobre(h[2],h[1],J.cabeza,-incl*.8-br*.25,-6*C(p)*w-E.mir,0);
      pierna(h,9,-1,pies[0].t,pies[0].f); pierna(h,12,1,pies[1].t,pies[1].f);
      for (const [b,s] of [[3,-1],[6,1]]) { const o=C(p)*s, am=mez(21,33,r)*w, fl=mez(13+9*Math.max(0,o)*w,84+10*o,r), hom=lado(J.hombro,s), cod=lado(J.codo,s), mun=lado(J.muneca,s); sobre(h[b],h[1],hom,o*am+mez(1.5,-4,r)-incl*.5+br*.5*(1-w),0,s*mez(-9.5,-5,r)); sobre(h[b+1],h[b],cod,fl,s*mez(6,24,r),0); sobre(h[b+2],h[b+1],mun,6,0,0); }
      h[15].copy(h[2]); h[16].copy(CERO);
    }
    // pegado a la pared: manos y pies se alternan con la altura que gana; al asomar, los brazos empujan hacia abajo
    function escala(h,f,dt) {
      E.w=E.r=0; E.t+=dt; const T=f.trepa, a=(f.y*1000)*3.1, s1=Math.sin(a), m=T.k===undefined ? 0 : esc(0,1,Math.min(1,T.k*1.5)), fin=T.k===undefined ? 0 : esc(.62,1,T.k); t1.makeTranslation(.018*s1*(1-m),-.02+.018*Math.cos(a*2)*(1-m)-.10*m*(1-fin),.02); const raiz=t1.clone(); sobre(h[0],raiz,J.pelvis,mez(mez(-5,-34,m),-3,fin),7*s1*(1-m),3*s1*(1-m)); sobre(h[1],h[0],J.torax,mez(mez(-7,-26,m),-2,fin),-9*s1*(1-m),0); E.mir+=(0-E.mir)*Math.min(1,dt*4); sobre(h[2],h[1],J.cabeza,mez(mez(16,24,m),4,fin),0,0);
      for (const [b,s] of [[9,-1],[12,1]]) { const u=.5+.5*s1*s, p=s>0?m:m*.55; const y=mez(mez(.15+.40*u,.52+.12*(s>0?1:0),p),ALT,fin), z=mez(mez(-.10-.12*u,-.26,p),.01*s,fin); pierna(h,b,s,new V3(mez(.135,.10,fin)*s,y,z),mez(mez(-24,-8,p),0,fin)); }
      for (const [b,s] of [[3,-1],[6,1]]) { const u=.5-.5*s1*s, hom=lado(J.hombro,s), cod=lado(J.codo,s), mun=lado(J.muneca,s); sobre(h[b],h[1],hom,mez(mez(128+34*u,62,m),6,fin),0,s*mez(-13,-9,fin)); sobre(h[b+1],h[b],cod,mez(mez(58-34*u,22,m),12,fin),s*10*(1-fin),0); sobre(h[b+2],h[b+1],mun,mez(-24,0,fin),0,0); }
      h[15].copy(h[2]); h[16].copy(CERO);
    }
    // en el aire: piernas recogidas al subir y brazos abiertos al caer
    function salto(h,f,dt) {
      E.w=E.r=0; E.t+=dt; const v=lim(f.aire||0,-9,5), sube=esc(-1.5,3.5,v), cae=esc(1,-6,v), al=Math.sin(E.t*9)*cae; t1.makeTranslation(0,0,0); const raiz=t1.clone(); sobre(h[0],raiz,J.pelvis,-6-6*sube,0,0); sobre(h[1],h[0],J.torax,-7-5*sube,0,2*al); E.mir+=(lim(f.mira||0,-58,58)-E.mir)*Math.min(1,dt*4); sobre(h[2],h[1],J.cabeza,8-10*cae,-E.mir,0);
      for (const [b,s] of [[9,-1],[12,1]]) pierna(h,b,s,new V3(.105*s,ALT+mez(.12,.24,sube)+(s>0?.09:0),mez(.05,-.05,sube)+(s>0?-.13:.10)),-24);
      for (const [b,s] of [[3,-1],[6,1]]) { const hom=lado(J.hombro,s), cod=lado(J.codo,s), mun=lado(J.muneca,s); sobre(h[b],h[1],hom,mez(18,52,sube)+8*al*s,0,s*mez(-58,-24,sube)); sobre(h[b+1],h[b],cod,mez(24,46,sube),0,0); sobre(h[b+2],h[b+1],mun,0,0,0); }
      h[15].copy(h[2]); h[16].copy(CERO);
    }
    function pedalea(h,f,dt) {
      const v=Math.abs(f.v); if (f.pedalea!==false && v>.15) E.ped=(E.ped+v*dt/(.355*2.35)/(2*Math.PI))%1; const a=E.ped*2*Math.PI, dur=f.fuerza||0, S0=B.sillin, bal=Math.sin(a)*1.4*Math.min(1,v/3); t1.makeTranslation(0,S0[1]+.108-J.pelvis.y,S0[2]+.006-J.pelvis.z); const raiz=t1.clone(); sobre(h[0],raiz,J.pelvis,-24-dur*4,0,bal*.5); sobre(h[1],h[0],J.torax,-19-dur*5,0,-bal*.4); E.mir+=(lim(f.mira||0,-55,55)-E.mir)*Math.min(1,dt*4); sobre(h[2],h[1],J.cabeza,34+dur*7,-E.mir*.9,0);
      const P=B.pedalier, La=.170; for (const [b,s] of [[9,-1],[12,1]]) { const g=a+(s>0?0:Math.PI), py=P[1]-Math.cos(g)*La, pz=P[2]-Math.sin(g)*La*-1, pie=-10+13*Math.cos(g-.7), cf=Math.cos(pie*G), sf=Math.sin(pie*G); pierna(h,b,s,new V3(s*.116,py+.012+ALT*cf-(PUN+ATR)*sf,pz+ALT*sf+(PUN+ATR)*cf),pie); }
      const st=f.dir*G, D0=B.dir0, D1=B.dir1, eje=new V3(D1[0]-D0[0],D1[1]-D0[1],D1[2]-D0[2]).normalize(), q=new Q().setFromAxisAngle(eje,-st), o=new V3(...D0); for (const [b,s] of [[3,-1],[6,1]]) { const w=new V3(s*(B.puno[0]-.012),B.puno[1]+.040,B.puno[2]+.052).sub(o).applyQuaternion(q).add(o), hom=lado(J.hombro,s), cod=lado(J.codo,s), mun=lado(J.muneca,s), S=pt(h[1],hom), K=medio(S,w,hom.distanceTo(cod),cod.distanceTo(mun),new V3(s*.62,-.75,.25)); tramo(h[b],S,K,hom,cod); tramo(h[b+1],K,w,cod,mun,s*35); const ded=new V3(mun.x+s*.18*.175,mun.y-.97*.175,mun.z-.15*.175), fin=new V3(-s*.05,-.055,-.15).applyQuaternion(q).add(w); tramo(h[b+2],w,fin,mun,ded,s*82); }
      h[15].copy(CERO); h[16].copy(h[2]);
      const b=HU.bici.value, giraX=(sal,padre,c,ang)=>sobre(sal,padre,a3.set(...c).clone(),ang/G); b[0].identity(); t1.makeRotationFromQuaternion(q); t1.setPosition(o.x,o.y,o.z); t2.makeTranslation(-o.x,-o.y,-o.z); b[1].multiplyMatrices(t1,t2); const rod=(f.anda||0)/.355%(2*Math.PI); giraX(b[2],b[1],B.del_,-rod); giraX(b[3],null,B.tras,-rod); giraX(b[4],null,B.pedalier,-a); for (const [k,s] of [[5,-1],[6,1]]) { const c=new V3(P[0]+s*.122,P[1]-s*La,P[2]), n=pt(b[4],c); b[k].makeTranslation(n.x-c.x,n.y-c.y,n.z-c.z); }
    }
    function rueda(f,dt) {
      const b=HU.auto.value, A=datos.auto.j, ac=lim(f.ac||0,-9,6), la=lim((f.gr||0)*G*f.v,-7,7); E.inc+=(ac*.42-E.inc)*Math.min(1,dt*5); E.lat+=(la*.62-E.lat)*Math.min(1,dt*5); const v=Math.abs(f.v), tr=Math.min(1,v/6)*(f.aspero||.3), n=f.anda||0, bot=(Math.sin(n*2.3)+Math.sin(n*5.1+1))*.0035*tr; a3.set(0,.55,0); sobre(b[0],null,a3.clone(),E.inc+Math.sin(n*3.1)*.22*tr,0,E.lat+Math.sin(n*2.1+2)*.25*tr); b[0].elements[13]+=bot;
      const rod=(n/A.r)%(2*Math.PI); [[-1,A.zd],[1,A.zd],[-1,A.zt],[1,A.zt]].forEach(([s,z],i)=>{ e1.set(-rod,i<2?-f.dir*G:0,0,'YXZ'); b[i+1].makeRotationFromEuler(e1); b[i+1].setPosition(s*A.x,A.r+lim(f.ruedas?.[i]||0,-.13,.13),z); });
    }
    const TAM={pie:[.13,.11,.00125],bici:[.05,.52,.00150],auto:[.80,2.35,.00345]}; let sueloAlto=null;
    // f: {paso, x, y, z (km), rum, v, anda, dir, gr, ac, mira, ver, alt(x,z)→km}
    function pon(f,dt) {
      if (!f || !prepara()) { grupo.visible=false; return false; } grupo.visible=true; const s=Math.sin(f.rum*G), c=Math.cos(f.rum*G), al=(lx,lz)=>(f.alt(f.x+(c*lx-s*lz)/1000,f.z+(s*lx+c*lz)/1000)-f.y)*1000; // altura del suelo (m) en coordenadas de la figura (x derecha, z atrás)
      let cab=0, ali=0; if (f.paso==='auto') { const A=datos.auto.j, h=[al(-A.x,A.zd),al(A.x,A.zd),al(-A.x,A.zt),al(A.x,A.zt)], fr=(h[0]+h[1])/2, at=(h[2]+h[3])/2, iz=(h[0]+h[2])/2, de=(h[1]+h[3])/2; cab=Math.atan2(fr-at,A.zt-A.zd)/G; ali=Math.atan2(de-iz,2*A.x)/G; const m=(fr+at)/2; f.ruedas=[[-1,A.zd],[1,A.zd],[-1,A.zt],[1,A.zt]].map(([sx,z],i)=>h[i]-(m+(z-(A.zd+A.zt)/2)*-Math.tan(cab*G)+sx*A.x*Math.tan(ali*G))); f.sube=m; }
      else if (f.paso==='bici') { const fr=al(0,-.585), at=al(0,.505); cab=Math.atan2(fr-at,1.09)/G; ali=lim(-(f.gr||0)*G*f.v/9.81/G*.85,-24,24); f.sube=(fr+at)/2; } else { f.sube=0; f.pend=lim((al(0,-.5)-al(0,.5)),-.6,.6); f.suelo=(x,z)=>al(x,z); }
      const k=Math.min(1,dt*(f.paso==='auto'?9:12)); if (E.de!==f.paso) { E.de=f.paso; E.cab=cab; E.ali=ali; } E.cab+=(cab-E.cab)*k; E.ali+=(ali-E.ali)*k; grupo.position.set(f.x,f.y+(f.sube||0)/1000,f.z); grupo.rotation.order='YXZ'; grupo.rotation.set((E.cab||0)*G,-f.rum*G,(E.ali||0)*G); grupo.scale.setScalar(.001);
      M.persona.visible=f.ver && f.paso!=='auto'; M.bici.visible=f.ver && f.paso==='bici'; M.auto.visible=f.ver && f.paso==='auto'; const h=HU.persona.value; if (f.paso==='pie') (f.trepa?escala:f.aire!==null&&f.aire!==undefined?salto:camina)(h,f,dt); else if (f.paso==='bici') pedalea(h,f,dt); else rueda(f,dt); grupo.updateMatrixWorld(true); return true;
    }
    return {grupo,M,HU,NH,TAM,prepara,pon,E,plano};
  })();

  // ================================================================ entorno realista
  // Tubería propia sobre WebGL2: el terreno, el mar, las vías, los edificios y la vegetación se iluminan en HDR y pasan por
  // niebla, resplandor y ACES; los datos (cuencas, curvas, rótulos, SAT) se dibujan después, con sus colores exactos.
  REAL=await (async()=>{
    const gl=renderer.getContext(), R=atlas.real, G=window.GLSL_REAL;
    const opciones={modo:'auto',hora:8.5,horaDatos:false,vias:'real',agua:.4,predios:.16,niebla:1,exposicion:1,edificios:true,vegetacion:true,
      ruido:true,normales:true,rugosidad:true,oclusion:true,sombras:true,sss:true,reflejo:true,causticas:true,borde:true,volumen:true,brillo:true,aces:true};
    const apto=Boolean(gl2 && R && gl.getExtension('EXT_color_buffer_float'));
    if (!apto) return {V:{},activo:false,visteFigura(){},previsto:false,fallo:false,avance:1,apto:false,opciones,pinta(){ camera.layers.mask=this.V.on && !this.V.datos ? 36 : 37; renderer.render(scene,camera); },capas:()=>null,viasReales:()=>false,adoptaRio(){},adoptaAgua(){},adopta(){},suelta(){},hondo(){},cambia(){}};
    const lineal=gl.getExtension('OES_texture_float_linear'), aniso=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    const info=gl.getExtension('WEBGL_debug_renderer_info'), tarjeta=info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '', lenta=/swiftshader|llvmpipe|basic render|software/i.test(tarjeta);
    // niveles de calidad: escala de la imagen, muestras por píxel, tejas, sombras de objetos, espejo, pasos de niebla
    const NIVEL={alta:{escala:1,msaa:4,teja:1024,luz:2048,sombra:2048,espejo:.5,niebla:18,ssao:10,arboles:1,doble:1,pr:1.7},media:{escala:1,msaa:0,teja:512,luz:1024,sombra:1024,espejo:.34,niebla:12,ssao:7,arboles:.62,doble:1,pr:1.25},baja:{escala:.72,msaa:0,teja:256,luz:512,sombra:0,espejo:0,niebla:8,ssao:0,arboles:.3,doble:0,pr:1}};
    let nivel=/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || lenta ? 'baja' : 'media', quiere=!lenta, activo=false, listo=false;
    const imagen=src=>loadImage(src), tex=(img,o={})=>{ const t=new T.Texture(img); t.flipY=false; t.format=o.gris?T.RGBAFormat:T.RGBAFormat; t.minFilter=o.sinMip?T.LinearFilter:T.LinearMipmapLinearFilter; t.magFilter=T.LinearFilter; t.anisotropy=o.sinMip?1:aniso; t.needsUpdate=true; return t; };
    const [iAlb,iPar,iMat,iPen,iMar]=await Promise.all([R.alb,R.par,R.mat,R.pen,R.mar].map(s=>s?imagen(s):null));

    // ---- alturas en la tarjeta gráfica: exactas (mismos triángulos que el relieve) y suavizadas
    const alturas=Float32Array.from(elevation,rawHeight), mitad=new Uint16Array(alturas.length), f32=new Float32Array(1), u32=new Uint32Array(f32.buffer);
    for (let i=0;i<alturas.length;i++) { f32[0]=Math.max(0,alturas[i]); const x=u32[0], e=((x>>>23)&255)-112, m=(x>>>13)&1023; mitad[i]=e<=0 ? 0 : e<<10|m; }
    let cima=0;
    for (const v of alturas) if (v>cima) cima=v;
    const dato=(d,w,h,f,t,l)=>{ const x=new T.DataTexture(d,w,h,f,t); x.minFilter=x.magFilter=l?T.LinearFilter:T.NearestFilter; x.generateMipmaps=false; x.needsUpdate=true; return x; };
    const altF=dato(alturas,grid.width,grid.height,T.RedFormat,T.FloatType,false), altL=dato(mitad,grid.width,grid.height,T.RedFormat,T.HalfFloatType,true);

    // ---- uniformes compartidos
    const v2=(x=0,y=0)=>({value:new T.Vector2(x,y)}), v3=(x=0,y=0,z=0)=>({value:new T.Vector3(x,y,z)}), n1=(x=0)=>({value:x});
    const U={uT:n1(),uEx:n1(exaggeration),uMojado:n1(),uNoche:n1(),uNube:n1(),uTecRim:n1(1),uTecSSS:n1(1),uTecRug:n1(1),uTecNor:n1(1),uTecRui:n1(1),uTecAO:n1(1),uTecSom:n1(1),uTecRef:n1(1),uTecCau:n1(1),
      uSpan:v2(width,depth),uGrid:v2(grid.width,grid.height),uViento:v2(-2,-3),uDeriva:v2(),uSol:v3(0,1,0),uSolC:v3(3,3,3),uCenit:v3(),uHoriz:v3(),uBrillo:v3(),uRebote:v3(),uTej:n1(null),uLuz:n1(null),uAO:n1(null),uJ:n1(1),uCerca:n1(0),uCamA:{value:new T.Vector4(0,0,0,0)},uCamB:v3(),uOri:v2(),uLamp:{value:Array.from({length:6},()=>new T.Vector4(0,0,0,0))},uYo:n1(null),uYoM:{value:new T.Matrix4()},uYoC:{value:new T.Vector4(0,0,0,0)},uYoA:{value:new T.Vector4(0,.1,.1,.004)},uYoV:{value:new T.Vector4(0,0,0,0)}};
    const M={uAlb:n1(tex(iAlb)),uPar:n1(iPar?tex(iPar):null),uMat:n1(null),uMat2:n1(null),uPen:n1(tex(iPen,{sinMip:true})),uCosta:n1(tex(shoreline.image)),uParC:{value:new T.Vector4(0,0,0,0)},uPenT:v2(iPen.width,iPen.height/2),uAltF:n1(altF),uAltL:n1(altL),uFinoI:n1(dato(FINO.ind,grid.width,grid.height,T.RGBAFormat,T.UnsignedByteType,false)),uFinoH:n1(dato(FINO.img,FINO.tw,FINO.th,T.RedFormat,T.FloatType,false)),uPxM:n1(.001),uRizo:n1(1),
      uSombra:n1(null),uSombraM:{value:new T.Matrix4()},uSombraR:n1(0),uFoco:{value:new T.Vector4()},uCorte:n1(-9),uDatos:n1(.5),uObj:n1(1),uAguaC:{value:new T.Vector4(0,0,0,0)}};
    Object.assign(M,{uPal:n1(null),uTipo:n1(0),uInu:n1(null),uInuK:n1(0)});
    M.uPen.value.minFilter=T.LinearFilter;
    if (iPar) { const [a,b,c,d]=R.caja; M.uParC.value.set((a-midX)/1000,(midY-d)/1000,1000/(c-a),1000/(d-b)); }
    const COM=G.comun, mats=new Set();
    function material(v,f,uniforms={},o={}) {
      const {defines={},comun=true,...resto}=o, m=new T.ShaderMaterial({uniforms:{...U,...M,...uniforms},defines:{...defines},vertexShader:(comun?COM:'precision highp float;\n')+(o.previoV||'')+G[v],fragmentShader:(comun?COM:'precision highp float; precision highp int; precision highp sampler2D;\n')+(o.previo||'')+G[f],side:T.DoubleSide,...Object.fromEntries(Object.entries(resto).filter(([k])=>!/^previo/.test(k)))});
      m.extensions.derivatives=true; mats.add(m); return m;
    }
    const mezcla={blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,blendSrcAlpha:T.OneFactor,blendDstAlpha:T.OneMinusSrcAlphaFactor};

    // ---- pases de pantalla completa
    const escP=new T.Scene(), camP=new T.Camera(), cuadro=new T.Mesh(new T.PlaneBufferGeometry(2,2)); cuadro.frustumCulled=false; escP.add(cuadro);
    function pase(m,destino,limpia=false) { cuadro.material=m; renderer.setRenderTarget(destino); const a=renderer.autoClear; renderer.autoClear=limpia; renderer.render(escP,camP); renderer.autoClear=a; }
    const post=(f,uniforms,o={})=>material('pantalla.vert',f,uniforms,{depthTest:false,depthWrite:false,...o});
    const destino=(w,h,o={})=>{ const r=new T.WebGLRenderTarget(Math.max(1,Math.round(w)),Math.max(1,Math.round(h)),{type:o.byte?T.UnsignedByteType:T.HalfFloatType,format:T.RGBAFormat,minFilter:o.mip?T.LinearMipmapLinearFilter:T.LinearFilter,magFilter:T.LinearFilter,wrapS:o.repite?T.RepeatWrapping:T.ClampToEdgeWrapping,wrapT:o.repite?T.RepeatWrapping:T.ClampToEdgeWrapping,depthBuffer:Boolean(o.prof),stencilBuffer:false}); r.texture.generateMipmaps=Boolean(o.mip); if (o.mip) r.texture.anisotropy=aniso; if (o.prof===2) { r.depthTexture=new T.DepthTexture(r.width,r.height,T.FloatType); r.depthTexture.format=T.DepthFormat; r.depthTexture.minFilter=r.depthTexture.magFilter=T.NearestFilter; } return r; };

    // ---- ruido procedural: una teja periódica por material, con relieve, claridad y altura
    const TEJAS=[[128,7.6],[72,2.3],[30,.55],[110,2.4],[26,.34],null,[0,0],[4.2,.022],[3.4,.030],[9,.030],[6,.10],[10,.17],[1,.018],[1,.032],[1.92,.10],[1.6,.010],[1.56,.010],[1.2,.008],[2.4,.06],[1.6,.004],[1.4,.05],[3,.012],[1.6,.06]];
    let tejas=null, tejaN=0; const mTeja=new Map(), matTeja=k=>{ if (!mTeja.has(k)) mTeja.set(k,k==='olas'?post('olasTeja.frag',{},{comun:false,previo:G.tejas}):k==='relieve'?post('relieveTeja.frag',{uA:n1(null),uK:n1(1),uN:n1(1)},{comun:false}):k==='copia'?post('copiaTeja.frag',{uA:n1(null)},{comun:false}):k==='obra'?post('alturaTeja.frag',{uC:n1(12)},{comun:false,previo:G.tejas+G.tejas2+'uniform int uC;\n#define teja obra\n',defines:{CAPA:'uC'}}):post('alturaTeja.frag',{},{comun:false,previo:G.tejas,defines:{CAPA:k}})); return mTeja.get(k); };
    // devuelve los pasos por separado: al abrir se hace uno por cuadro
    function pasosTejas(n) {
      if (tejaN===n) return [];
      const niveles=Math.log2(n)+1; let t, A, B;
      return [()=>{ tejaN=n; t=gl.createTexture(); A=destino(n,n,{repite:true}); B=destino(n,n,{byte:true}); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY,t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY,niveles,gl.RGBA8,n,n,TEJAS.length); renderer.state.reset(); },
        ...TEJAS.map((q,i)=>Object.assign(()=>{
          const mR=matTeja('relieve'), mC=matTeja('copia'); mR.uniforms.uA.value=mC.uniforms.uA.value=A.texture; mR.uniforms.uN.value=n;
          if (!q) pase(matTeja('olas'),B); else { const mT=matTeja(i>11?'obra':i); if (i>11) mT.uniforms.uC.value=i; pase(mT,A); if (q[0]) { mR.uniforms.uK.value=q[1]/q[0]; pase(mR,B); } else pase(mC,B); }
          gl.bindFramebuffer(gl.FRAMEBUFFER,renderer.properties.get(B).__webglFramebuffer); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY,t); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,0,0,n,n); renderer.state.reset(); renderer.setRenderTarget(null); },{usa:[matTeja('relieve'),matTeja('copia'),matTeja(!q?'olas':i>11?'obra':i)]})),
        ()=>{ gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY,t); gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
          for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,v);
          const ext=gl.getExtension('EXT_texture_filter_anisotropic'); if (ext) gl.texParameterf(gl.TEXTURE_2D_ARRAY,ext.TEXTURE_MAX_ANISOTROPY_EXT,aniso);
          A.dispose(); B.dispose(); if (tejas) gl.deleteTexture(renderer.properties.get(tejas).__webglTexture);
          tejas=new T.DataTexture2DArray(null,n,n,TEJAS.length); tejas.version=0; renderer.properties.get(tejas).__webglTexture=t; U.uTej.value=tejas; renderer.state.reset(); renderer.setRenderTarget(null); }];
    }
    const haceTejas=n=>{ for (const f of pasosTejas(n)) f(); };

    // ---- materiales del suelo: el mapa de códigos se convierte en pesos y se guarda para plantar la vegetación
    const matW=iMat.width, matH=iMat.height, codigo=(()=>{ const c=document.createElement('canvas'); c.width=matW; c.height=matH; const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(iMat,0,0); const o=new Uint8Array(matW*matH); for (let y=0;y<matH;y+=256) { const h=Math.min(256,matH-y), d=x.getImageData(0,y,matW,h).data; for (let i=0,k=y*matW;i<d.length;i+=4,k++) o[k]=Math.round(d[i]/24); } c.width=c.height=1; return o; })();
    iMat.removeAttribute('src'); const claro=(()=>{ // claridad del satélite, para poner cada árbol donde hay una copa oscura
      const im=iPar||iAlb, w=im.width, h=im.height, c=document.createElement('canvas'); c.width=w; c.height=256; const x=c.getContext('2d',{willReadFrequently:true}), o=new Uint8Array(w*h);
      for (let y=0;y<h;y+=256) { const q=Math.min(256,h-y); x.clearRect(0,0,w,256); x.drawImage(im,0,-y); const d=x.getImageData(0,0,w,q).data; for (let i=0,k=y*w;i<d.length;i+=4,k++) o[k]=(d[i]*3+d[i+1]*4+d[i+2])>>3; }
      const [a,b,e,f]=iPar?R.caja:atlas.bounds; return {o,w,h,x0:(a-midX)/1000,z0:(midY-f)/1000,kx:w*1000/(e-a),kz:h*1000/(f-b)};
    })();
    let pesos=null, pesos2=null;
    function hacePesos(f) {
      const c=new Uint8Array(codigo.length); for (let i=0;i<c.length;i++) c[i]=codigo[i]*24;
      const t=dato(c,matW,matH,T.RedFormat,T.UnsignedByteType,false), m=post('pesos.frag',{uC:n1(t),uModo:n1(0)},{comun:false}); t.unpackAlignment=1; pesos?.dispose(); pesos2?.dispose(); pesos=destino(matW*f,matH*f,{byte:true,mip:true}); pase(m,pesos); M.uMat.value=pesos.texture; m.uniforms.uModo.value=1; pesos2=destino(matW*f,matH*f,{byte:true,mip:true}); pase(m,pesos2); M.uMat2.value=pesos2.texture; t.dispose(); mats.delete(m); m.dispose();
    }

    // ---- sombra del relieve y oclusión: se recalculan solo cuando cambia el sol o la exageración
    let luz=null, ao=null, firmaLuz='', firmaAO='';
    const mLuz=post('luz.frag',{uCima:n1(1)},{defines:{PASOS:52}}), mAO=post('ao.frag',{});
    function haceLuz() {
      const N=NIVEL[nivel], fs=[U.uSol.value.x,U.uSol.value.y,U.uSol.value.z].map(v=>v.toFixed(3)).join()+exaggeration+nivel, fa=exaggeration+nivel, asp=width/depth, w=asp>=1?N.luz:N.luz*asp, h=asp>=1?N.luz/asp:N.luz;
      if (fa!==firmaAO) { firmaAO=fa; if (!ao || Math.abs(ao.width-Math.round(w/2))>1) { ao?.dispose(); ao=destino(w/2,h/2,{byte:true}); } pase(mAO,ao); U.uAO.value=ao.texture; }
      if (fs!==firmaLuz && opciones.sombras) { firmaLuz=fs; if (!luz || Math.abs(luz.width-Math.round(w))>1) { luz?.dispose(); luz=destino(w,h,{byte:true}); } mLuz.uniforms.uCima.value=cima*exaggeration+.002; pase(mLuz,luz); U.uLuz.value=luz.texture; }
      if (!luz) { luz=destino(4,4,{byte:true}); renderer.setRenderTarget(luz); const c=renderer.getClearColor().clone(), a=renderer.getClearAlpha(); renderer.setClearColor(0xffffff,1); renderer.clear(); renderer.setClearColor(c,a); U.uLuz.value=luz.texture; }
    }

    // ---- objetos del entorno (capa 1; el espejo dibuja la 3 y el mapa de sombras la 4)
    const mundo=new T.Group(); scene.add(mundo);
    const pone=(m,orden,extra=[])=>{ m.layers.set(1); for (const e of extra) m.layers.enable(e); m.renderOrder=orden; m.frustumCulled=false; mundo.add(m); return m; };
    const cieloM=pone(new T.Mesh(new T.PlaneBufferGeometry(2,2),material('cielo.vert','cielo.frag',{uPVi:{value:new T.Matrix4()}},{depthWrite:false,depthTest:true,depthFunc:T.LessEqualDepth})),-30);
    const E={uMar:n1(tex(iMar,{sinMip:true})),uMarT:v2(iMar.width,iMar.height/2),uEspejo:n1(null),uEspejoF:n1(0),uPantalla:v2(1,1)};
    Object.assign(E,{uMarY:n1(-.0004),uCamM:v2(),uOl:{value:Array.from({length:6},()=>new T.Vector2())},uOnda:{value:Array.from({length:14},()=>new T.Vector4())}});
    const marM=pone(new T.Mesh(discoMar(),material('mar.vert','mar.frag',E,{previo:G.olas,polygonOffset:true,polygonOffsetFactor:0,polygonOffsetUnits:6})),-20); marM.position.y=E.uMarY.value;
    const terrM=pone(new T.Mesh(mesh,material('terreno.vert','terreno.frag',{},{defines:{DOBLE:1},...mezcla})),-10,[3]);

    // ---- vías: una sola malla con superficie, ancho y marcas por tramo
    const ANCHO_KM=.001, vias=(()=>{
      const pos=[], nor=[], av=[], as=[], ind=[], faroles=[], postes=[], g=atlas.geometry[2], tramos=[], NV=R.vias.nombres; let kn=0;
      g.groups.forEach((b,i)=>b.shapes.forEach((p,j)=>tramos.push({p,t:R.vias.tipos[i],s:R.vias.tramos[i][j*3],a:R.vias.tramos[i][j*3+1]/10,m:R.vias.tramos[i][j*3+2],n:NV ? NV.nombres[NV.de[kn++]] || '' : ''})));
      tramos.sort((a,b)=>(b.t===8?3.5:b.t)-(a.t===8?3.5:a.t));
      // los quiebres del trazo se redondean (como mucho 9 m a cada lado): una calzada no dobla en punta
      const suaves=p=>{ const n=p.length/2; if (n<3) return p; const o=[p[0],p[1]]; for (let i=1;i<n-1;i++) { const x=p[i*2], z=p[i*2+1], ax=p[i*2-2]-x, az=p[i*2-1]-z, bx=p[i*2+2]-x, bz=p[i*2+3]-z, la=Math.hypot(ax,az), lb=Math.hypot(bx,bz); if (la<.1 || lb<.1) continue; const co=-(ax*bx+az*bz)/(la*lb); if (co>.995) { o.push(x,z); continue; } const c=Math.min(la*.45,lb*.45,co<0?3.5:9), x0=x+ax/la*c, z0=z+az/la*c, x1=x+bx/lb*c, z1=z+bz/lb*c, k=co<.6?6:4; for (let j=0;j<=k;j++) { const t=j/k, u=1-t; o.push(u*u*x0+2*u*t*x+t*t*x1,u*u*z0+2*u*t*z+t*t*z1); } } o.push(p[p.length-2],p[p.length-1]); return o; };
      const mat=(x,z)=>codigo[Math.min(matH-1,Math.max(0,Math.floor((z/depth+.5)*matH)))*matW+Math.min(matW-1,Math.max(0,Math.floor((x/width+.5)*matW)))];
      tramos.forEach(({p,t,s,a,m},k)=>{
        p=suaves(p); const q=[]; for (let i=0;i<p.length;i+=2) { const x=p[i], z=p[i+1]; if (q.length) { const [u,v]=q[q.length-1], d=Math.hypot(x-u,z-v); if (d<.05) continue; const n=Math.ceil(d/14); for (let c=1;c<n;c++) q.push([u+(x-u)*c/n,v+(z-v)*c/n]); } q.push([x,z]); }
        if (q.length<2) return;
        const e=(i,j)=>{ const d=Math.hypot(q[i][0]-q[j][0],q[i][1]-q[j][1]), f=Math.min(1,a*.3/d); q[i]=[q[i][0]+(q[i][0]-q[j][0])*f,q[i][1]+(q[i][1]-q[j][1])*f]; }; e(0,1); e(q.length-1,q.length-2);
        let largo=0; for (let i=1;i<q.length;i++) largo+=Math.hypot(q[i][0]-q[i-1][0],q[i][1]-q[i-1][1]);
        const az=(k*.61803398)%1, ini=pos.length/3; let d=0; tramos[k].q=Float32Array.from(q.flat());
        for (let i=0;i<q.length;i++) {
          const o=q[Math.max(0,i-1)], c=q[i], s2=q[Math.min(q.length-1,i+1)], l1=Math.hypot(c[0]-o[0],c[1]-o[1])||1, l2=Math.hypot(s2[0]-c[0],s2[1]-c[1])||1; let nx=0, nz=0; if (i) { nx-=(c[1]-o[1])/l1; nz+=(c[0]-o[0])/l1; } if (i<q.length-1) { nx-=(s2[1]-c[1])/l2; nz+=(s2[0]-c[0])/l2; } const n=Math.hypot(nx,nz)||1, u=i&&i<q.length-1?Math.min(1.8,2/n):1; nx=nx/n*u; nz=nz/n*u; if (i) d+=l1;
          for (const l of [1,-1]) { pos.push(c[0]/1000,0,c[1]/1000); nor.push(nx*l,nz*l); av.push(l,d,az,largo); as.push(s,a/2,m,t); }
          if (i) { const b=ini+i*2; ind.push(b-2,b-1,b,b,b-1,b+1); }
        }
        // postes de alumbrado en las calles de los pueblos: cada 34 m, a un lado y al otro
        if (t<5 || t===8) { let c=0, r=(.5-az)*34; if (r<0) { r+=34; c=1; } d=0; for (let i=1;i<q.length;i++) { const dx=q[i][0]-q[i-1][0], dz=q[i][1]-q[i-1][1], l=Math.hypot(dx,dz); while (r<=d+l) { const f=(r-d)/l, X=q[i-1][0]+dx*f, Z=q[i-1][1]+dz*f; if ((mat(X/1000,Z/1000)===7 || m>>2&1) && r>2 && r<largo-2) { const lado=(c%2)*2-1, nx=-dz/l*lado, nz=dx/l*lado, b=a/2+.62, px=(X+nx*b)/1000, pz=(Z+nz*b)/1000, y=ground(px,pz); postes.push(px,y,pz,Math.atan2(nz,-nx)); faroles.push(px-nx*.00162,y,pz-nz*.00162,.7+.5*((postes.length*.0342)%1)); } r+=34; c++; } d+=l; } }
      });
      const geo=new T.BufferGeometry(), at=(n,d,k)=>geo.setAttribute(n,new T.Float32BufferAttribute(d,k)); at('position',pos,3); at('aN',nor,2); at('aV',av,4); at('aS',as,4); geo.setIndex(ind);
      const ma=[0,1].map(f=>material('via.vert','via.frag',{uPase:n1(f)},{depthWrite:false,...mezcla})), mallas=ma.map((m,f)=>pone(new T.Mesh(geo,m),-6+f*.1));
      return {mallas,faroles:Float32Array.from(faroles),postes:Float32Array.from(postes),tramos};
    })();
    const faros=(()=>{ const g=new T.InstancedBufferGeometry(), b=new T.PlaneBufferGeometry(2,2); g.setIndex(b.index); g.setAttribute('position',b.attributes.position); g.setAttribute('aI',new T.InstancedBufferAttribute(vias.faroles.length?vias.faroles:new Float32Array(4),4)); g.maxInstancedCount=vias.faroles.length/4; return pone(new T.Mesh(g,material('farol.vert','farol.frag',{},{depthWrite:false,transparent:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor})),40); })();

    // ---- lagunas con lámina plana
    const lagunas=(()=>{ const pos=[], ind=[]; for (const {p,z} of R.lagunas) { const c=[]; let h=[]; for (let i=0;i<p.length;i+=2) { c.push(new T.Vector2(p[i]/1000,p[i+1]/1000)); h.push(ground(p[i]/1000,p[i+1]/1000)); } h.sort((a,b)=>a-b); const y=Math.max(z/1000,h[Math.floor(h.length*.35)],.0002)+.0003, b=pos.length/3; for (const v of c) pos.push(v.x,y,v.y); for (const t of T.ShapeUtils.triangulateShape(c,[])) ind.push(b+t[0],b+t[1],b+t[2]); } const g=new T.BufferGeometry(); g.setAttribute('position',new T.Float32BufferAttribute(pos,3)); g.setIndex(ind); return ind.length?pone(new T.Mesh(g,material('laguna.vert','laguna.frag',{},{previo:G.olas+G.dulce,depthWrite:false,...mezcla})),-8):null; })();

    // ---- infraestructura: huella del catastro, altura medida en el modelo de superficie, techo y tipo de uso
    const INF=(()=>{
      const I=atlas.infra, b=decodeBytes(I.ed.b), n=I.ed.n; let k=0; const toma=(C,m)=>{ const B=C.BYTES_PER_ELEMENT*m, o=new C(b.slice(k,k+B).buffer); k+=B; return o; };
      const x=toma(Int32Array,n), z=toma(Int32Array,n), h=toma(Uint16Array,n), hb=toma(Uint16Array,n), cota=toma(Int16Array,n), gid=toma(Uint16Array,n), nom=toma(Uint16Array,n), nv=toma(Uint8Array,n), t=toma(Uint8Array,n), pisos=toma(Uint8Array,n), mat=toma(Uint8Array,n), caida=toma(Uint8Array,n), eje=toma(Uint8Array,n), fl=toma(Uint8Array,n), rgb=toma(Uint8Array,n*3); let s=0; for (const v of nv) s+=v-1; const d=toma(Int16Array,s*2);
      for (let i=1;i<n;i++) { x[i]+=x[i-1]; z[i]+=z[i-1]; }
      const p=new Array(n); let j=0; for (let i=0;i<n;i++) { let u=x[i], v=z[i]; const q=[[u/10,v/10]]; for (let c=1;c<nv[i];c++) { u+=d[j++]; v+=d[j++]; q.push([u/10,v/10]); } p[i]=q; }
      const pal=new Uint8Array(64*4), tipo=new Map(); for (const [id,nombre,color,grupo] of I.tipos) { tipo.set(id,{id,nombre,color,grupo,ver:true,n:0}); const c=parseInt(color.slice(1),16); pal.set([c>>16,c>>8&255,c&255,255],id*4); }
      const tex=dato(pal,64,1,T.RGBAFormat,T.UnsignedByteType,false);
      const TD=new Set([17,37,38,39,42,46,47]); return {I,n,p,h,hb,cota,gid,nom,t,pisos,mat,caida,eje,fl,rgb,tipo,pal,tex,ob:I.ob,tend:b=>TD.has(b.k||b.t)};
    })();
    M.uPal.value=INF.tex;
    const areaDe=p=>Math.abs(p.reduce((s,q,i)=>{ const v=p[(i+1)%p.length]; return s+q[0]*v[1]-v[0]*q[1]; },0))/2;
    // parte un polígono con una recta: devuelve el lado donde (x,z)·n >= c
    const mitadP=(p,nx,nz,c)=>{ const o=[]; for (let i=0;i<p.length;i++) { const a=p[i], b=p[(i+1)%p.length], da=a[0]*nx+a[1]*nz-c, db=b[0]*nx+b[1]*nz-c; if (da>=0) o.push(a); if ((da>0&&db<0)||(da<0&&db>0)) { const f=da/(da-db); o.push([a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f]); } } return o; };
    const dentroP=(p,x,z)=>{ let s=false; for (let i=0,j=p.length-1;i<p.length;j=i++) { const a=p[i], b=p[j]; if ((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0]) s=!s; } return s; };
    // mismo sorteo entero que usa el sombreador: así los detalles en relieve caen justo sobre sus puertas y ventanas
    const hs=(a,b)=>{ a=(Math.imul(a>>>0,374761393)^Math.imul(b>>>0,668265263))>>>0; a=Math.imul(a^(a>>>13),1274126177)>>>0; return (a^(a>>>16))>>>0; }, hf=a=>(a>>>8)/16777216, lin=(c,k=1)=>{ const v=typeof c==='string'?parseInt(c.slice(1),16):c; return [v>>16,v>>8&255,v&255].map(q=>Math.pow(q/255,2.2)*k); };

    // ---- aspecto por tipo de uso. v: ventana [ancho, alto, alféizar, clase]; m: [módulo, vanos al frente, al lado, atrás]; z: zócalo [alto, material] y franja [altura, ancho]; pb: planta baja (0 casa, 1 local, 2 portón, 3 arcada, 4 acceso vidriado, 5 caseta técnica, 6 templo, 7 puerta simple)
    const PIEZAS=['#000000','#dcdcd6','#8f9294','#3c4146','#6b4a2e','#a3502f','#2c6a8f','#2f7a56','#b3282b','#d9a62c','#e9e6dc','#4a3423','#17191c','#c8ccce','#7c2f22','#1f4d73','#c9c2b2','#5d6468'];
    const ASPECTO=[
      {v:[1.40,1.15,.95,0],m:[2.9,.76,.42,.34],z:[.42,0,0,0],cz:'#a59c8e',pb:0,lo:.45,cm:'#d9dad6',ba:.55,re:.45},
      {v:[1.10,1.15,.90,2],m:[2.8,.72,.44,.36],z:[.55,4,0,0],pb:0,cm:'#5b3a22',ba:.30,re:.04},
      {v:[1.20,1.10,1.0,0],m:[3.1,.62,.30,.28],z:[0,0,0,0],pb:0,lo:1,cm:'#8b8f90',ba:.20,re:.35},
      {v:[1.55,1.40,.80,0],m:[3.3,.88,.62,.50],z:[.95,4,0,0],pb:4,lo:.65,cm:'#46301f',ba:.80,re:0},
      {v:[1.55,1.20,.95,0],m:[3.2,.84,.36,.34],z:[.32,7,0,0],cz:'#8b8d8a',pb:1,lo:.80,cm:'#b9bdbd',ba:.35,re:.12},
      {v:[1.90,1.10,1.15,3],m:[3.0,.82,.64,.60],z:[1.05,7,1.24,.26],cz:'#d6e3e7',cf:'#1c7fa0',pb:4,lo:.5,cm:'#cfd6d8',ba:0,re:.08,ic:1},
      {v:[2.10,1.15,1.15,1],m:[3.2,.90,.74,.62],z:[1.05,0,1.16,.14],cz:'#4b7db4',cf:'#e7b528',pb:7,lo:.6,cm:'#c4c9cb',ba:0,re:.30},
      {v:[1.95,1.55,.85,3],m:[2.9,.92,.72,.62],z:[.85,4,0,0],pb:4,lo:.6,cm:'#4b5257',ba:0,re:.05},
      {v:[.84,2.2,1.05,6],m:[3.4,.92,.74,.30],z:[.60,4,0,0],pb:6,lo:0,cm:'#5a3a20',ba:0,re:0,ic:2},
      {v:[1.45,1.10,1.0,0],m:[3.0,.82,.52,.40],z:[.95,0,1.06,.20],cz:'#33497f',cf:'#d8b04a',pb:4,lo:.5,cm:'#c9ccce',ba:0,re:.50,ic:3},
      {v:[1.45,1.10,1.0,0],m:[3.6,.82,.52,.40],z:[1.0,0,1.12,.22],cz:'#a3201c',cf:'#e9e9e6',pb:2,lo:.5,cm:'#c9ccce',ba:0,re:.10,ic:3},
      {v:[2.40,.70,3.1,4],m:[4.4,.62,.62,.55],z:[1.3,1,0,0],cz:'#b9b4a8',pb:2,lo:0,cm:'#8d9499',ba:0,re:0},
      {v:[1.30,.60,2.5,5],m:[4.4,.36,.22,.16],z:[.95,1,0,0],cz:'#a9a49a',pb:2,lo:0,cm:'#7d8487',ba:0,re:0},
      {v:[1.20,.70,1.3,5],m:[3.8,.34,.24,.20],z:[.80,1,0,0],cz:'#a9a49a',pb:2,lo:0,cm:'#6b5236',ba:0,re:0},
      {v:[1.70,1.30,.90,3],m:[3.0,.76,.30,.28],z:[.30,7,2.72,.46],cz:'#d8dadb',cf:'#c8262a',pb:1,lo:0,cm:'#d9dcdd',ba:0,re:0},
      {v:[1.20,.70,1.7,5],m:[3.2,.56,.42,.36],z:[.85,0,0,0],cz:'#6f7c86',pb:5,lo:.3,cm:'#70787d',ba:0,re:0,ic:4},
      {v:[1.20,.70,1.7,5],m:[3.2,.50,.36,.30],z:[.85,0,0,0],cz:'#2c78b4',pb:5,lo:.3,cm:'#c9d2d6',ba:0,re:0,ic:5},
      {v:[.80,.60,1.50,0],m:[2.6,.18,.10,.06],z:[0,0,0,0],pb:7,lo:0,cm:'#8b8f90',ba:0,re:0},
      {v:[1.90,1.20,1.0,3],m:[4.0,.86,.62,.50],z:[.50,7,0,0],cz:'#c9ccc8',pb:3,lo:.6,cm:'#5f6a70',ba:0,re:0},
      {v:[1.60,1.25,.90,2],m:[3.2,.78,.52,.46],z:[1.0,4,0,0],pb:4,lo:.3,cm:'#4a3220',ba:.3,re:0},
      {v:[1,1,1,0],m:[9,0,0,0],z:[0,0,0,0],pb:8,lo:0,cm:'#8b8f90',ba:0,re:0}
    ];
    const uEst=(()=>{ const W=64, H=32, d=new Float32Array(W*H*4), pon=(x,y,v)=>d.set(v,(y*W+x)*4); ASPECTO.forEach((a,i)=>{ pon(0,i,a.v); pon(1,i,a.m); pon(2,i,a.z); pon(3,i,[...lin(a.cz||'#8d8478',.70),a.pb]); pon(4,i,[...lin(a.cf||'#ffffff',.70),a.lo||0]); pon(5,i,[...lin(a.cm,.62),a.ba||0]); pon(6,i,[a.re||0,a.ic||0,0,0]); }); PIEZAS.forEach((c,i)=>pon(i,31,[...lin(c,.72),1])); return {value:dato(d,W,H,T.RGBAFormat,T.FloatType,false)}; })();
    const TONOS={casa:['#f2efe6','#f3f1ea','#efe8d6','#ece1c6','#ecdcb4','#e4c6a8','#d3e0e4','#c3d5ca','#e4ccc2','#cf9f7c','#aebfcc','#d9d1c4','#c8b093','#b9c6a9','#e2d6ba','#e0e3df','#f0ece0','#e8e4da'],hotel:['#f4f1e8','#efe6d2','#e5cfa9','#d3ab82','#f5f5f2','#c9ad8c','#e8dac4','#dcc3a0'],local:['#f0ece2','#ebdcb6','#d7e3e6','#e2bd99','#cfd8cf','#f3f3f0','#bccbd7','#e1caac'],salud:['#f4f6f5','#eef4f5'],aula:['#f3efe2','#f1e6c4','#e9eef0','#efe9da'],publico:['#eef0ee','#e2e2dc','#d8dcdc','#e8e4d8'],templo:['#f4f1e7','#efe3c6','#f3e9d8','#e9dcc4'],guardia:['#eceff0','#dfe4e6'],plancha:['#aeb6b8','#8fa3ad','#b9b5a8','#7f9a8c','#c2c7c6','#93a6b5'],madera:['#8f7053','#7d6047','#9c805f','#6f5745','#a58d6c','#76897c','#8b979e'],tecnica:['#dfe2e0','#d5d9d8','#cfd3d0'],puerto:['#e8ecec','#d9e4e8','#eef0ea'],ciencia:['#e8e0cf','#d7c8a8','#cdb994','#efe8d8'],gris:['#a5a29a','#9b9992','#b0aca2']};
    const GRIS='#a3a097', LADRILLO='#b3603c', unoDe=(l,f)=>l[Math.min(l.length-1,Math.floor(f*l.length))];
    // [aspecto, material del muro, color] de cada edificio; el azar solo decide lo que ningún dato dice
    function viste1(k,az,area,alta,pisos) {
      const t=INF.t[k], r=(az*57.31)%1, s=(az*91.7)%1, n=(INF.I.nombres[INF.nom[k]]||'').toLowerCase(), G=TONOS;
      if (t===1) { const mad=alta>130?.30:.07; if (r<mad) return [1,3,unoDe(G.madera,s)]; if (r>.86) return [2,1,GRIS]; if (r>.82) return [2,2,LADRILLO]; return [0,0,unoDe(G.casa,s)]; }
      if (t===20) return r<.42 ? [17,1,GRIS] : r<.70 ? [17,5,unoDe(G.plancha,s)] : r<.86 ? [17,3,unoDe(G.madera,s)] : [17,0,unoDe(G.casa,s)];
      if (t===2) return r<.10 ? [3,3,unoDe(G.madera,s)] : r<.17 ? [3,4,GRIS] : [3,0,unoDe(G.hotel,s)];
      if (t===3) return r<.06 ? [4,3,unoDe(G.madera,s)] : [4,0,unoDe(G.local,s)];
      if (t===4) return [5,0,unoDe(G.salud,s)]; if (t===5) return [6,0,unoDe(G.aula,s)]; if (t===6) return [7,0,unoDe(G.publico,s)]; if (t===7) return [8,0,unoDe(G.templo,s)];
      if (t===8) return /bomber/.test(n) ? [10,0,'#f0efec'] : [9,0,unoDe(G.guardia,s)]; if (t===9) return [11,5,unoDe(G.plancha,s)]; if (t===10||t===19) return [18,0,unoDe(G.puerto,s)];
      if (t===11||t===17) return r<.62 ? [12,5,unoDe(G.plancha,s)] : [12,1,GRIS]; if (t===12) return r<.36 ? [13,3,unoDe(G.madera,s)] : r<.72 ? [13,1,GRIS] : [13,5,unoDe(G.plancha,s)];
      if (t===13) return [14,0,'#f3f3f1']; if (t===14) return [15,0,unoDe(G.tecnica,s)]; if (t===15) return [16,0,'#eef2f3']; if (t===16) return [INF.h[k]<160?20:15,6,'#b3afa5']; if (t===18) return r<.3 ? [19,4,GRIS] : r<.5 ? [19,3,unoDe(G.madera,s)] : [19,0,unoDe(G.ciencia,s)];
      return [0,0,unoDe(G.casa,s)];
    }
    // la madera queda para casas y cabañas: un edificio alto o grande lleva muro enlucido
    const sensato=(q,e)=>q[1]===3 && (e.pisos>2 || e.area>260) ? [q[0]===1?0:q[0],0,unoDe(TONOS.casa,(e.az*91.7)%1)] : q;
    // un edificio: planta, apoyo en el terreno y forma del techo; techo(x,z) da la altura de la cubierta sobre la base (m)
    class Edif {
      constructor(k) {
        const p0=INF.p[k], c=p0.length, az=this.az=(k*.7548776662)%1, cx=p0.reduce((s,q)=>s+q[0],0)/c, cz=p0.reduce((s,q)=>s+q[1],0)/c, enc=1-(.004+.008*az)/Math.max(1.5,p0.reduce((s,q)=>Math.max(s,Math.hypot(q[0]-cx,q[1]-cz)),0)), p=this.p=p0.map(q=>[cx+(q[0]-cx)*enc,cz+(q[1]-cz)*enc]); this.i=k; this.h=INF.h[k]/100; this.cx=cx; this.cz=cz; this.r=0; let a=1e9,b=1e9,e=-1e9,d=-1e9; for (const [x,z] of p) { a=Math.min(a,x); b=Math.min(b,z); e=Math.max(e,x); d=Math.max(d,z); this.r=Math.max(this.r,Math.hypot(x-cx,z-cz)); } this.b=[a,b,e,d];
        // el piso se apoya en la media del terreno bajo la planta y el muro baja hasta pasar la esquina más honda
        let y=ground(cx/1000,cz/1000), bajo=y; for (const q of p) { const g=ground(q[0]/1000,q[1]/1000); y+=g; bajo=Math.min(bajo,g); } this.y=y=Math.max(0,y/(c+1)); this.bajo=Math.min(y,Math.max(bajo,-.0004)); this.area=areaDe(p);
        const cae=INF.caida[k]/10, mt=INF.mat[k], f=mt>>4&7; this.abierta=(mt>>3&1)===1; this.pisos=Math.max(1,INF.pisos[k]); this.forma=0; this.cae=0; this.al=this.h; let m=mt&7;
        // eje mayor de la planta: orienta nervios, tejas y paños
        let L=0; this.ex=1; this.ez=0; for (let i=0;i<c;i++) { const q=p[(i+1)%c], l=Math.hypot(q[0]-p[i][0],q[1]-p[i][1]); if (l>L) { L=l; this.ex=(q[0]-p[i][0])/l; this.ez=(q[1]-p[i][1])/l; } }
        if (f>0 && cae>.2) { this.forma=f; this.cae=cae; this.al=this.h-cae; const g=INF.eje[k]/128*Math.PI, ux=this.ux=-Math.sin(g), uz=this.uz=Math.cos(g); let lo=1e9, hi=-1e9; for (const q of p) { const v=q[0]*ux+q[1]*uz; lo=Math.min(lo,v); hi=Math.max(hi,v); } this.cen=(lo+hi)/2; this.med=Math.max(.5,(hi-lo)/2); if (f===4) { const wx=this.wx=Math.cos(g), wz=this.wz=Math.sin(g); lo=1e9; hi=-1e9; for (const q of p) { const v=q[0]*wx+q[1]*wz; lo=Math.min(lo,v); hi=Math.max(hi,v); } this.cen2=(lo+hi)/2; this.tes=Math.max(0,(hi-lo)/2-this.med); } }
        const t=INF.t[k], r=(az*37.9)%1; if (!m) m=t===12||t===11||t===17||this.forma ? 3 : t===16 ? 1 : this.pisos>1 ? (r<.72?1:3) : r<.46?1:3; if (m===4) m=this.forma===3 ? 3 : (t===2||t===3||t===18||t===1&&this.forma&&r<.25) && this.forma ? 5 : 4; this.mt=m;
        // antepecho en las azoteas de losa; alero en el resto
        this.ant=m===1 && !this.forma && !this.abierta && this.area>22 && t!==16 && r<.66 ? .32+.62*((az*71.3)%1) : 0; this.vuelo=this.ant ? 0 : this.area<14 ? .14 : m===1 ? .16+.22*r : this.forma===3 ? .10 : this.forma ? .38+.30*r : .26+.16*r;
      }
      techo(x,z) { const f=this.forma; if (!f) return this.h; const d=(x*this.ux+z*this.uz-this.cen)/this.med; if (f===1) return this.h-this.cae*Math.abs(d); if (f===2) return this.h-this.cae*(d+1)/2; if (f===3) return this.h-this.cae*Math.min(1.12,d*d); return this.h-this.cae*Math.min(1.35,Math.max(Math.abs(d)*this.med,Math.abs(x*this.wx+z*this.wz-this.cen2)-this.tes)/this.med); }
    }
    const zonasEd=[], uEd={value:null}, uRot={value:null}, mEd=material('edif.vert','edif.frag',{uEd,uEst,uRot},{previo:G.mat}), mEdP=new T.ShaderMaterial({uniforms:{...U,...M,uEd},vertexShader:COM+G['edif.vert'],fragmentShader:'varying vec3 vE; flat varying vec4 vQ; void main(){ if(vQ.x>12.5&&(vQ.x<13.5||vQ.x>14.5)&&fract(vE.y/.11)>.25) discard; gl_FragColor=vec4(1.); }',side:T.DoubleSide}); let edListo=false, muros=null; const edis=[];
    // vértices en arreglos compactos: 36 bytes cada uno
    function Malla(cap=2048) { let P=new Float32Array(cap*3), E=new Float32Array(cap*3), N=new Int8Array(cap*4), I=new Uint16Array(cap*4), X=new Uint32Array(cap*2), n=0, m=0; const crece=(A,C)=>{ const B=new C(A.length*2); B.set(A); return B; }, q8=v=>Math.max(-127,Math.min(127,Math.round(v*127)));
      return {v(x,y,z,h,u,w,nx,ny,nz,ed,ca,hc=0,yo=0) { if (n===cap) { cap*=2; P=crece(P,Float32Array); E=crece(E,Float32Array); N=crece(N,Int8Array); I=crece(I,Uint16Array); } const a=n*3, b=n*4; P[a]=x/1000; P[a+1]=y; P[a+2]=z/1000; E[a]=h; E[a+1]=u; E[a+2]=w; N[b]=q8(nx); N[b+1]=q8(ny); N[b+2]=q8(nz); I[b]=ed; I[b+1]=ca; I[b+2]=Math.max(0,Math.min(65535,Math.round(hc*100))); I[b+3]=Math.max(0,Math.round(yo*100)+1000); return n++; },
        t(a,b,c) { if (m+3>X.length) X=crece(X,Uint32Array); X[m++]=a; X[m++]=b; X[m++]=c; }, get n(){ return n; }, geo() { const g=new T.BufferGeometry(); g.setAttribute('position',new T.BufferAttribute(P.slice(0,n*3),3)); g.setAttribute('aE',new T.BufferAttribute(E.slice(0,n*3),3)); g.setAttribute('aN',new T.BufferAttribute(N.slice(0,n*4),4,true)); g.setAttribute('aI',new T.BufferAttribute(I.slice(0,n*4),4)); g.setIndex(new T.BufferAttribute(X.slice(0,m),1)); g.computeBoundingSphere(); return g; }}; }
    // coordenadas del techo: a lo largo de la cumbrera y por la caída, en metros desde la cumbrera
    function cubre(Z,e,q,fx,fz,cara,v0,dy=0,H=null) { if (q.length<3) return; const s=Math.hypot(fx,fz), pl=s<1e-4, dx=pl?-e.ez:fx/s, dz=pl?e.ex:fz/s, k=Math.sqrt(1+s*s), y=e.y, base=pl?e.cx*dx+e.cz*dz:v0, ny=1/k, id=[]; for (const w of q) id.push(Z.v(w[0],y,w[1],(H===null?e.techo(w[0],w[1]):H)+dy,w[0]*dz-w[1]*dx-(e.cx*dz-e.cz*dx),(w[0]*dx+w[1]*dz-base)*k,pl?dx:fx*ny,pl?0:ny,pl?dz:fz*ny,e.i,cara)); for (const t of T.ShapeUtils.triangulateShape(q.map(w=>new T.Vector2(w[0],w[1])),[])) Z.t(id[t[0]],id[t[1]],id[t[2]]); }
    // reparte la cubierta en faldones y llama a f(polígono, pendiente x, pendiente z, distancia de la cumbrera)
    function faldones(e,p,f) {
      const {ux,uz,cen,med,cae,forma}=e; if (!forma) { f(p,0,0,0); return; }
      if (forma===4) { const s=cae/med, {wx,wz,cen2,tes}=e; for (const g of [1,-1]) { let q=mitadP(p,ux*g,uz*g,cen*g); q=mitadP(q,ux*g-wx,uz*g-wz,cen*g-cen2-tes); q=mitadP(q,ux*g+wx,uz*g+wz,cen*g+cen2-tes); f(q,ux*g*s,uz*g*s,cen*g); q=mitadP(p,wx*g-ux,wz*g-uz,cen2*g-cen+tes); q=mitadP(q,wx*g+ux,wz*g+uz,cen2*g+cen+tes); f(q,wx*g*s,wz*g*s,cen2*g+tes); } return; }
      const lim=forma===1 ? [-9,0,9] : forma===3 ? [-1.3,-.75,-.5,-.25,0,.25,.5,.75,1.3] : [-9,9]; for (let i=1;i<lim.length;i++) { let q=mitadP(p,ux,uz,cen+lim[i-1]*med); q=mitadP(q,-ux,-uz,-(cen+lim[i]*med)); const a=Math.max(-1,lim[i-1]), b=Math.min(1,lim[i]), m=(a+b)/2, s=forma===1 ? Math.sign(m)*cae/med : forma===2 ? cae/(2*med) : 2*m*cae/med; f(q,ux*s,uz*s,forma===2 ? cen-med : s>0 ? cen : -cen); }
    }
    // puntos donde un muro cruza la cumbrera o cambia de pendiente
    function cortesDe(e,a,q,l) { const ts=[0,1], {ux,uz,cen,med,forma}=e; if (forma===1||forma===3) { const da=(a[0]*ux+a[1]*uz-cen)/med, db=(q[0]*ux+q[1]*uz-cen)/med; for (const k of forma===1?[0]:[-.75,-.5,-.25,0,.25,.5,.75]) if ((da<k&&db>k)||(da>k&&db<k)) ts.push((k-da)/(db-da)); ts.sort((m,n)=>m-n); } else if (forma===4) { const n=Math.min(12,Math.ceil(l/1.6)); for (let j=1;j<n;j++) ts.splice(ts.length-1,0,j/n); } return ts; }
    function haceEdificios() {
      edListo=true; const n=INF.n, EXM=Number($('exag').max)||4, W=256, DT=new Float32Array(W*Math.ceil(n*4/W)*4); let nm=0; for (let k=0;k<n;k++) { const e=new Edif(k); e.w0=nm; nm+=e.p.length; edis.push(e); } muros=new Float32Array(nm*4);
      // rejillas de 24 m: edificios vecinos y tramos de calle
      const CE=24, kc=(i,j)=>i*65537+j, gE=new Map(), gC=new Map(), mete=(g,a,b,c,d,o)=>{ for (let j=Math.floor(b/CE);j<=Math.floor(d/CE);j++) for (let i=Math.floor(a/CE);i<=Math.floor(c/CE);i++) { const k=kc(i,j); let l=g.get(k); if (!l) g.set(k,l=[]); l.push(o); } };
      for (const e of edis) mete(gE,...e.b,e); for (const {q,a,t} of vias.tramos) if (q && t!==7) for (let i=2;i<q.length;i+=2) { const x=q[i-2], z=q[i-1], u=q[i], v=q[i+1]; mete(gC,Math.min(x,u)-20,Math.min(z,v)-20,Math.max(x,u)+20,Math.max(z,v)+20,[x,z,u,v,a/2]); }
      for (const e of edis) { // papel de cada muro: a la calle, de lado o atrás; y hasta dónde lo tapa el vecino
        const p=e.p, c=p.length, D=[]; let mejor=1e9, nx0=0, nz0=0; for (let i=0;i<c;i++) { const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]), nx=l?-(q[1]-a[1])/l:0, nz=l?(q[0]-a[0])/l:0, mx=(a[0]+q[0])/2, mz=(a[1]+q[1])/2; let hc=1e9, tap=0; for (const f of [.2,.5,.8]) { const x=a[0]+(q[0]-a[0])*f+nx*.5, z=a[1]+(q[1]-a[1])*f+nz*.5; let t=-1e9; for (const o of gE.get(kc(Math.floor(x/CE),Math.floor(z/CE)))||[]) { if (o===e || x<o.b[0]||x>o.b[2]||z<o.b[1]||z>o.b[3]) continue; const y=(o.y-e.y)*1000+o.al; if (y>t && dentroP(o.p,x,z)) t=y; } if (t>.8) { tap++; hc=Math.min(hc,t); } } if (tap<2) hc=0;
          let co=1e9; if (l>1.8 && !(hc>e.al-1.2)) for (const [x,z,u,v,w] of gC.get(kc(Math.floor(mx/CE),Math.floor(mz/CE)))||[]) { const dx=u-x, dz=v-z, f=Math.max(0,Math.min(1,((mx-x)*dx+(mz-z)*dz)/(dx*dx+dz*dz||1))), ex=x+dx*f-mx, ez=z+dz*f-mz, d=Math.hypot(ex,ez); if ((ex*nx+ez*nz)/(d||1)>.35) co=Math.min(co,d-w); } const v=co-Math.min(l,12)*.18+(l<2.4?4:0); D.push([l,nx,nz,hc,co,v]); if (v<mejor) { mejor=v; nx0=nx; nz0=nz; } }
        if (mejor>1e8) { let l=0; for (const d of D) if (d[0]>l && !(d[3]>e.al-1)) { l=d[0]; nx0=d[1]; nz0=d[2]; } for (const d of D) if (d[0]===l) { d[4]=0; mejor=d[5]=0; } }
        D.forEach(([l,nx,nz,hc,co,v],i)=>{ const a=p[i], q=p[(i+1)%c], gz=(Math.max(0,ground((a[0]+q[0])/2000+nx*.0004,(a[1]+q[1])/2000+nz*.0004))-e.y)*1000, FH=Math.max(2.5,Math.min(4.4,(e.al-.3)/e.pisos)), o=(e.w0+i)*4; muros[o]=Math.round(l*100)/100; muros[o+1]=v<=mejor+1.4||co<5&&v<mejor+7 ? 0 : nx*nx0+nz*nz0<-.55 ? 2 : 1; muros[o+2]=hc; muros[o+3]=gz>-1&&gz<Math.min(.7,FH-2.3) ? gz : 0; }); }
      // datos por edificio y mallas por zonas de 900 m
      const T0=new Map(); for (const e of edis) {
        const k=e.i, p=e.p, c=p.length, [es,mw,cw]=sensato(viste1(k,e.az,e.area,e.y*1000,e.pisos),e), rg=INF.rgb.subarray(k*3,k*3+3), med=rg[0]+rg[1]+rg[2]>0, r=(e.az*23.7)%1; e.es=es; e.mw=mw; const FH=e.FH=Math.max(2.5,Math.min(4.4,(e.al-.3)/e.pisos)), var1=.92+.14*((e.az*11.9)%1); let ct=med ? [rg[0],rg[1],rg[2]].map(v=>Math.pow(v/255,2.2)*.74) : lin(e.mt===1 ? unoDe(['#9b978d','#a8a49a','#8d8a82','#b4afa3'],r) : e.mt===2 ? '#a5532f' : e.mt===5 ? '#8b7452' : unoDe(['#a9aeb0','#9da3a4','#8a4a38','#b3b6b5','#4e7890','#8f8a84','#5b7f68'],r),.74); if (e.mt===2 && med) { const te=lin('#a5532f',.74); ct=ct.map((v,i)=>v*.72+te[i]*.28); } if (e.mt===5) { const te=lin('#8b7452',.74); ct=ct.map((v,i)=>v*.45+te[i]*.55); }
        e.ct=ct; e.cw=lin(cw,.70*var1); DT.set([INF.t[k],es,e.az,e.al,...ct,e.mt,...e.cw,mw,FH,e.pisos,e.h,k],k*16);
        const id=Math.floor(p[0][0]/900)+','+Math.floor(p[0][1]/900); let Z=T0.get(id); if (!Z) T0.set(id,Z=Malla(8192)); const g0=INF.hb[k] ? INF.hb[k]/100-.12 : -Math.min(30,(e.y-e.bajo)*1000*EXM+1.2);
        for (let i=0;i<c;i++) { const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]); if (l<.05) continue; const nx=-(q[1]-a[1])/l, nz=(q[0]-a[0])/l, o=(e.w0+i)*4, L=muros[o], ca=16*muros[o+1], hc=muros[o+2], yo=muros[o+3], ts=cortesDe(e,a,q,l);
          for (let j=1;j<ts.length;j++) { const A=[a[0]+(q[0]-a[0])*ts[j-1],a[1]+(q[1]-a[1])*ts[j-1]], B=[a[0]+(q[0]-a[0])*ts[j],a[1]+(q[1]-a[1])*ts[j]], u0=L*ts[j-1], u1=L*ts[j], hA=e.techo(A[0],A[1]), hB=e.techo(B[0],B[1]); if (e.abierta) { const v=Z.n, s=-.55; for (const [w,h,u] of [[A,hA+s,u0],[B,hB+s,u1],[A,hA,u0],[B,hB,u1]]) Z.v(w[0],e.y,w[1],h,u,L,nx,0,nz,k,12+16*(INF.t[k]===13?8:1)); Z.t(v,v+1,v+2); Z.t(v+2,v+1,v+3); continue; }
            const v=Z.n; Z.v(A[0],e.y,A[1],g0,u0,L,nx,0,nz,k,ca,hc,yo); Z.v(B[0],e.y,B[1],g0,u1,L,nx,0,nz,k,ca,hc,yo); Z.v(A[0],e.y,A[1],hA,u0,L,nx,0,nz,k,ca,hc,yo); Z.v(B[0],e.y,B[1],hB,u1,L,nx,0,nz,k,ca,hc,yo); Z.t(v,v+1,v+2); Z.t(v+2,v+1,v+3); } }
        faldones(e,p,(q,fx,fz,v0)=>cubre(Z,e,q,fx,fz,fx||fz?2:1,v0));
        if (e.abierta) { faldones(e,p,(q,fx,fz,v0)=>cubre(Z,e,q,fx,fz,4,v0,-.5)); e.pies=pilares(e); for (const [x,z] of e.pies) caja3(Z,e,x,z,e.ex,e.ez,.17,.17,g0,e.techo(x,z)-.45,10,0); }
      }
      uEd.value=dato(DT,W,DT.length/W/4,T.RGBAFormat,T.FloatType,false); for (const Z of T0.values()) { const m=pone(new T.Mesh(Z.geo(),mEd),-2,[3,4]); m.userData.c=m.geometry.boundingSphere.center.clone(); m.userData.r=m.geometry.boundingSphere.radius+.03; zonasEd.push(m); }
    }
    // pilares de una cubierta abierta: en las esquinas y cada seis metros, metidos bajo el alero
    function pilares(e) { const o=[], p=e.p, c=p.length; for (let i=0;i<c;i++) { const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]); if (l<2) continue; const n=Math.max(1,Math.round(l/6.2)); for (let j=0;j<n;j++) { const x=a[0]+(q[0]-a[0])*j/n, z=a[1]+(q[1]-a[1])*j/n, d=Math.hypot(e.cx-x,e.cz-z)||1, k=Math.min(.3,.55/d), X=x+(e.cx-x)*k, Z=z+(e.cz-z)*k; if (!o.some(v=>Math.hypot(v[0]-X,v[1]-Z)<2.4)) o.push([X,Z]); } } return o; }
    // caja con lados a lo largo de (ex,ez) y su perpendicular; a, b: medios lados (m)
    function caja3(Z,e,x,z,ex,ez,a,b,h0,h1,cara,color,abajo=false) { const px=-ez, pz=ex, ca=cara+16*color, k=e.i, E=[[ex,ez,a,b],[px,pz,b,a],[-ex,-ez,a,b],[-px,-pz,b,a]]; for (const [nx,nz,d,w] of E) { const tx=nz, tz=-nx, v=Z.n; for (const [s,h] of [[-1,h0],[1,h0],[-1,h1],[1,h1]]) Z.v(x+nx*d+tx*w*s,e.y,z+nz*d+tz*w*s,h,w*s,2*w,nx,0,nz,k,ca); Z.t(v,v+1,v+2); Z.t(v+2,v+1,v+3); } for (const [h,ny] of abajo?[[h1,1],[h0,-1]]:[[h1,1]]) { const v=Z.n; for (const [s,t] of [[-1,-1],[1,-1],[-1,1],[1,1]]) Z.v(x+ex*a*s+px*b*t,e.y,z+ez*a*s+pz*b*t,h,a*s,b*t,0,ny,0,k,ca); Z.t(v,v+1,v+2); Z.t(v+2,v+1,v+3); } }
    // solo se dibuja lo que cae dentro de la vista: cada malla lleva su esfera
    const fruE=new T.Frustum(), pvE=new T.Matrix4(), esfE=new T.Sphere(); function recorta(m) { if (!m.visible) return; const u=m.userData; esfE.center.set(u.c.x,u.c.y*exaggeration,u.c.z); esfE.radius=u.r+.04*exaggeration; if (fruE.intersectsSphere(esfE)) m.layers.enable(1); else m.layers.disable(1); }
    // ---- detalle cercano: aleros, antepechos, balcones, toldos, gradas, rótulos y equipos, por celdas de 96 m alrededor de la cámara
    const DET=(()=>{
      const CD=96, por=new Map(), hechas=new Map(), clave=(i,j)=>i*65537+j, hayRot=new Map(); let listo=false, ultimaT=0, reloj=0;
      function reparte() {
        listo=true; for (const e of edis) { const k=clave(Math.floor(e.cx/CD),Math.floor(e.cz/CD)); let l=por.get(k); if (!l) por.set(k,l=[]); l.push(e); }
        // un rótulo por nombre: en el muro de calle más largo del conjunto
        const G=new Map(); for (const e of edis) { const m=INF.nom[e.i]; if (!m || e.abierta && INF.t[e.i]!==13 || INF.t[e.i]===1 || INF.t[e.i]===20) continue; const k=m+'|'+Math.round(e.cx/70)+'|'+Math.round(e.cz/70); let b=null, L=0; const c=e.p.length; for (let i=0;i<c;i++) { const o=(e.w0+i)*4, l=muros[o]-(muros[o+1]===0?0:30)-(muros[o+2]>2.4?40:0)+Math.min(9,e.h)*.6; if (l>L||!b) { L=l; b=i; } } const v=G.get(k); if (!v || L>v[2]) G.set(k,[e,b,L]); }
        for (const [e,i] of G.values()) hayRot.set(e,i);
      }
      const moduloDe=(e,L)=>{ const M0=ASPECTO[e.es].m[0], nm=L<1.25?0:Math.max(1,Math.floor(L/M0+.42)); return [nm,L/Math.max(nm,1)]; };
      // piezas con volumen de un edificio, en metros: caja de centro (x,z), eje (ex,ez), medios lados a y b, y alturas sobre la base
      function partes(e) {
        if (e.partes) return e.partes; const P=e.partes=[], A=ASPECTO[e.es], k=e.i, p=e.p, c=p.length, t=INF.t[k], FH=e.FH, mete=(W,u,o,a,b,h0,h1,x={})=>{ const r={x:W.a[0]+W.tx*u+W.nx*o,z:W.a[1]+W.tz*u+W.nz*o,ex:W.tx,ez:W.tz,a,b,h0,h1,...x}; P.push(r); return r; }; let esc=false;
        if (e.abierta) { if (t===13) { const n=e.area>120?2:1; for (let i=0;i<n;i++) { const s=n>1?(i?1:-1)*Math.min(4.5,e.r*.36):0, x=e.cx+e.ex*s, z=e.cz+e.ez*s; P.push({t:'isla',x,z,ex:-e.ez,ez:e.ex,a:1.7,b:.55,h0:-.3,h1:.16,s:1}); for (const q of [-.75,.75]) P.push({t:'surtidor',x:x-e.ez*q,z:z+e.ex*q,ex:-e.ez,ez:e.ex,a:.42,b:.27,h0:.16,h1:1.85,s:1}); } } return P; }
        for (let i=0;i<c;i++) {
          const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]); if (l<1.2) continue; const o=(e.w0+i)*4, L=muros[o], rol=muros[o+1], hc=muros[o+2], yo=muros[o+3], tx=(q[0]-a[0])/l, tz=(q[1]-a[1])/l, W={i,a,tx,tz,nx:-tz,nz:tx,L}, hb=hs(k,Math.floor(L*100+.5)), [nm,mw]=moduloDe(e,L); if (!nm) continue; const kd=Math.floor(hf(hs(hb,777))*nm), suelo=u=>(Math.max(0,ground((a[0]+tx*u+W.nx*.9)/1000,(a[1]+tz*u+W.nz*.9)/1000))-e.y)*1000;
          if (rol===0) {
            if (A.ba>0) for (let s=1;s<e.pisos;s++) { if (!(hf(hs(hb,s*31+7))<A.ba)) continue; const n=Math.floor(hf(hs(hb,s*31+9))*nm), h=s*FH, b=Math.min(.86,mw*.5-.14); if (b<.2 || h<hc+.1 || h+2.2>e.al || suelo((n+.5)*mw)>h-2.1) continue; const w=Math.min(L,mw*1.02+.3)/2, u=Math.max(w,Math.min(L-w,(n+.5)*mw)); mete(W,u,.48,w,.48,h-.14,h+.02,{t:'balcon',s:1,borde:.95,W}); }
            if (A.pb===1 && FH>2.75 && hf(hs(hb,555))<.62) { const col=[5,6,7,8,9,14,15][Math.floor(hf(hs(hb,556))*7)]; for (let n=0;n<nm;n++) { if (nm>2.5 && n===kd && e.pisos>1.5) continue; if (hf(hs(hb,557+n))>.78 || hc>1.5) continue; mete(W,(n+.5)*mw,0,Math.max(.4,mw*.5-.06),1.05,yo+2.26,yo+2.66,{t:'toldo',c:col,W}); } }
            // gradas cuando la puerta queda por encima de la calle
            const pu=A.pb===6?Math.floor(nm*.5):kd, conP=A.pb===0||A.pb===4||A.pb===6||A.pb===7&&(e.az*57.31)%1<.8||A.pb===1&&nm>2.5&&e.pisos>1.5; if (conP && yo===0 && hc<1) { const u=(pu+.5)*mw, d=-suelo(u); if (d>.2 && d<2.7) { const n=Math.ceil(d/.175), an=A.pb===4||A.pb===6?1.5:.72; for (let j=0;j<n;j++) { const h=-j*d/n; mete(W,u,.42+(j?.42+.28*(j-.5):0),an,j?.14:.42,h-d/n-.6-(n-j)*.02,h-.01,{t:'grada',s:1}); } } }
          } else if (hc<1.5) {
            if ((e.es===3||e.es===4||e.es===7||e.es===5||e.es===0&&e.pisos>1) && nm>1) for (let s=0;s<e.pisos;s++) { const f=hf(hs(hb,900+s)); if (f>(e.es===0?.16:.42)) continue; const n=1+Math.floor(hf(hs(hb,930+s))*(nm-1)); mete(W,n*mw,.17,.41,.16,s*FH+(s?0:Math.max(0,yo))+1.95,s*FH+(s?0:Math.max(0,yo))+2.5,{t:'aire'}); }
            if (!esc && rol===2 && e.al>4.4 && [2,3,4,5,6,8,9,10,11,14,15,19].includes(t) && L>2.2 && (e.az*43.1)%1<.7) { esc=true; const u=L-.75, su=suelo(u); mete(W,u,.17,.24,.02,su+.25,e.techo(a[0]+tx*u,a[1]+tz*u)+(e.ant||0)+.95,{t:'escalera',W}); }
          }
          const ir=hayRot.get(e); if (ir===i) { const n=INF.I.nombres[INF.nom[k]], alto=e.pisos>1&&FH>2.6 ? FH+.02 : e.al>=3.15 ? e.al-.40 : e.al+(e.ant||0)+.30, H=e.pisos>1?.66:.58, w=Math.max(1.1,Math.min(L*.94,.27*n.length*H/.6+.7))/2; mete(W,L/2,.07,w,.05,Math.max(alto,yo+2.62)-H/2,Math.max(alto,yo+2.62)+H/2,{t:'rotulo',n,W,tipo:t}); }
        }
        if (t===7 && e.area>70) { let b=0, m=-1; for (let i=0;i<c;i++) { const o=(e.w0+i)*4; if (muros[o+1]===0 && muros[o]>m) { m=muros[o]; b=i; } } const a=p[b], q=p[(b+1)%c], x=(a[0]+q[0])/2+(e.cx-(a[0]+q[0])/2)*.10, z=(a[1]+q[1])/2+(e.cz-(a[1]+q[1])/2)*.10, l=Math.hypot(q[0]-a[0],q[1]-a[1])||1, h=e.techo(x,z)+(e.ant||0)*.4, B={x,z,ex:(q[0]-a[0])/l,ez:(q[1]-a[1])/l,s:1}; P.push({...B,t:'cruz',a:.09,b:.09,h0:h-.1,h1:h+2.1},{...B,t:'cruz',a:.62,b:.08,h0:h+1.30,h1:h+1.46},{...B,t:'cruz',a:.30,b:.30,h0:h-.1,h1:h+.32}); }
        return P;
      }
      const pend=(e,x,z)=>{ const f=e.forma; if (!f) return [0,0,0]; const {ux,uz,cen,med,cae}=e, d=(x*ux+z*uz-cen)/med; if (f===1) { const g=d<0?-1:1, s=cae/med*g; return [ux*s,uz*s,cen*g]; } if (f===2) { const s=cae/(2*med); return [ux*s,uz*s,cen-med]; } if (f===3) { const s=2*Math.max(-1,Math.min(1,d))*cae/med; return [ux*s,uz*s,s>0?cen:-cen]; } const w=x*e.wx+z*e.wz-e.cen2, s=cae/med; if (Math.abs(d)*med>=Math.abs(w)-e.tes) { const g=d<0?-1:1; return [ux*g*s,uz*g*s,cen*g]; } const g=w<0?-1:1; return [e.wx*g*s,e.wz*g*s,e.cen2*g+e.tes]; };
      // contorno desplazado: d(i) es cuánto sale cada muro (m); en cada esquina se cortan las dos rectas desplazadas
      function contorno(e,d) { const p=e.p, c=p.length, N=p.map((a,i)=>{ const q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1])||1; return [-(q[1]-a[1])/l,(q[0]-a[0])/l]; }); return p.map((v,i)=>{ const j=(i+c-1)%c, a=N[j], b=N[i], da=d(j), db=d(i), k=a[0]*b[0]+a[1]*b[1]; if (Math.abs(k)>.96) return [v[0]+b[0]*(da+db)/2,v[1]+b[1]*(da+db)/2]; const q=1-k*k, A=(da-db*k)/q, B=(db-da*k)/q; let x=a[0]*A+b[0]*B, z=a[1]*A+b[1]*B; const l=Math.hypot(x,z), m=2.2*Math.max(Math.abs(da),Math.abs(db)); if (l>m) { x*=m/l; z*=m/l; } return [v[0]+x,v[1]+z]; }); }
      const cuatro=(Z,v)=>{ Z.t(v,v+1,v+2); Z.t(v+2,v+1,v+3); };
      function construye(Z,R,e) {
        const p=e.p, c=p.length, k=e.i, y=e.y, vu=e.vuelo, ant=e.ant, dI=i=>muros[(e.w0+i)*4+2]>e.al-1.4 ? .015 : vu;
        if (vu>.02) { const pA=contorno(e,dI), gr=e.mt===1?.20:e.mt===2?.13:e.mt===5?.24:.085, col=e.mt===1?1:e.mt===2?14:e.mt===5?4:0; // alero: faldón, canto y cielo raso
          for (let i=0;i<c;i++) { const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]); if (l<.05) continue; const A0=pA[i], Q0=pA[(i+1)%c], nx=-(q[1]-a[1])/l, nz=(q[0]-a[0])/l, ts=cortesDe(e,a,q,l), fuera=t=>t<=0?A0:t>=1?Q0:[a[0]+(q[0]-a[0])*t+nx*dI(i),a[1]+(q[1]-a[1])*t+nz*dI(i)];
            for (let j=1;j<ts.length;j++) { const at=t=>[a[0]+(q[0]-a[0])*t,a[1]+(q[1]-a[1])*t], A=at(ts[j-1]), B=at(ts[j]), Af=fuera(ts[j-1]), Bf=fuera(ts[j]), [fx,fz,v0]=pend(e,(Af[0]+Bf[0])/2,(Af[1]+Bf[1])/2), s=Math.hypot(fx,fz), pl=s<1e-4, dx=pl?-e.ez:fx/s, dz=pl?e.ex:fz/s, kk=Math.sqrt(1+s*s), base=pl?e.cx*dx+e.cz*dz:v0, H=w=>e.techo(w[0],w[1]), uv=w=>[w[0]*dz-w[1]*dx-(e.cx*dz-e.cz*dx),(w[0]*dx+w[1]*dz-base)*kk];
              let v=Z.n; for (const w of [A,B,Af,Bf]) { const [m,n]=uv(w); Z.v(w[0],y,w[1],H(w),m,n,pl?dx:fx/kk,pl?0:1/kk,pl?dz:fz/kk,k,pl?1:2); } cuatro(Z,v); v=Z.n; for (const w of [A,B,Af,Bf]) { const [m,n]=uv(w); Z.v(w[0],y,w[1],H(w)-gr,m,n,pl?dx:fx/kk,pl?0:1/kk,pl?dz:fz/kk,k,4); } cuatro(Z,v);
              v=Z.n; for (const [w,o,m] of [[Af,-gr,0],[Bf,-gr,l],[Af,.012,0],[Bf,.012,l]]) Z.v(w[0],y,w[1],H(w)+o,m,l,nx,0,nz,k,(e.mt===3||e.mt===4?14:3)+16*col); cuatro(Z,v); } } }
        if (ant) { const pI=contorno(e,()=>-.15), h=e.h, t=h+ant; for (let i=0;i<c;i++) { const a=p[i], q=p[(i+1)%c], l=Math.hypot(q[0]-a[0],q[1]-a[1]); if (l<.05) continue; const a2=pI[i], q2=pI[(i+1)%c], nx=-(q[1]-a[1])/l, nz=(q[0]-a[0])/l, o=(e.w0+i)*4, L=muros[o], ca=16*muros[o+1]; let v=Z.n; for (const [w,H,u] of [[a,h,0],[q,h,L],[a,t,0],[q,t,L]]) Z.v(w[0],y,w[1],H,u,L,nx,0,nz,k,ca,muros[o+2],muros[o+3]); cuatro(Z,v); v=Z.n; for (const [w,H,u] of [[a2,h,0],[q2,h,l],[a2,t,0],[q2,t,l]]) Z.v(w[0],y,w[1],H,u,l,-nx,0,-nz,k,3); cuatro(Z,v); v=Z.n; for (const [w,u,n] of [[a,0,0],[q,l,0],[a2,0,.15],[q2,l,.15]]) Z.v(w[0],y,w[1],t,u,n,0,1,0,k,3); cuatro(Z,v); } }
        // columnas de espera con varilla: la losa que aguarda otro piso
        if (e.mt===1 && INF.t[k]===1 && !e.forma && e.area>40 && e.pisos<3 && (e.az*29.3)%1<.24) for (let i=0;i<c;i++) { const a=p[(i+c-1)%c], v=p[i], q=p[(i+1)%c], cr=(v[0]-a[0])*(q[1]-v[1])-(v[1]-a[1])*(q[0]-v[0]); if (cr<0 || Math.hypot(v[0]-a[0],v[1]-a[1])<2 || Math.hypot(q[0]-v[0],q[1]-v[1])<2) continue; const d=Math.hypot(e.cx-v[0],e.cz-v[1])||1, x=v[0]+(e.cx-v[0])/d*.42, z=v[1]+(e.cz-v[1])/d*.42; caja3(Z,e,x,z,e.ex,e.ez,.13,.13,e.h-.05,e.h+.34,10,0); for (const [m,n] of [[1,1],[1,-1],[-1,1],[-1,-1]]) { const X=x+(e.ex*m-e.ez*n)*.085, W=z+(e.ez*m+e.ex*n)*.085, w0=Z.n; for (const [s,h] of [[-1,e.h+.3],[1,e.h+.3],[-1,e.h+1.05],[1,e.h+1.05]]) Z.v(X+.008*s,y,W+.008*s,h,0,0,.7,0,-.7,k,5+16*14); cuatro(Z,w0); } }
        const plano=(P,u0,u1,o0,h0,o1,h1,cara,col,E)=>{ const W=P.W, v=Z.n, pt=(u,o)=>[W.a[0]+W.tx*u+W.nx*o,W.a[1]+W.tz*u+W.nz*o], lo=Math.hypot(o1-o0,h1-h0), nn=lo?(h1-h0)/lo:1, no=lo?-(o1-o0)/lo:0; let j=0; for (const [u,o,h] of [[u0,o0,h0],[u1,o0,h0],[u0,o1,h1],[u1,o1,h1]]) { const q=pt(u,o), uv=E?E[j]:[u-u0,j<2?0:lo]; j++; Z.v(q[0],y,q[1],h,uv[0],uv[1],W.nx*nn,no,W.nz*nn,k,cara+16*col); } cuatro(Z,v); };
        for (const q of partes(e)) { const cj=(cara,col,ab)=>caja3(Z,e,q.x,q.z,q.ex,q.ez,q.a,q.b,q.h0,q.h1,cara,col,ab);
          if (q.t==='balcon') { cj(3,1,true); const u=(q.x-q.W.a[0])*q.W.tx+(q.z-q.W.a[1])*q.W.tz, t=q.h1+q.borde, col=ASPECTO[e.es].v[3]===2?4:[12,1,3,4][Math.floor((e.az*63.7)%1*4)]; for (const [u0,u1,o0,o1] of [[u-q.a+.03,u+q.a-.03,.92,.92]]) plano(q,u0,u1,o0,q.h1,o1,t,13,col); for (const s of [-1,1]) { const X=q.x+q.ex*(q.a-.03)*s, Y=q.z+q.ez*(q.a-.03)*s, v=Z.n; for (const [w,h,m] of [[-.46,q.h1,0],[.44,q.h1,.9],[-.46,t,0],[.44,t,.9]]) Z.v(X+q.W.nx*w,y,Y+q.W.nz*w,h,m,h-q.h1,q.ex*s,0,q.ez*s,k,13+16*col); cuatro(Z,v); } caja3(Z,e,q.x+q.W.nx*.44,q.z+q.W.nz*.44,q.ex,q.ez,q.a-.02,.025,t-.02,t+.03,5,col); }
          else if (q.t==='toldo') { const u=(q.x-q.W.a[0])*q.W.tx+(q.z-q.W.a[1])*q.W.tz; plano(q,u-q.a,u+q.a,q.b,q.h0+.02,.02,q.h1,7,q.c); plano(q,u-q.a,u+q.a,q.b,q.h0-.17,q.b,q.h0+.02,7,q.c); for (const s of [-1,1]) { const v=Z.n, U=u+q.a*s; for (const [o,h] of [[.02,q.h0+.02],[q.b,q.h0-.05],[.02,q.h1],[q.b,q.h0+.02]]) Z.v(q.W.a[0]+q.W.tx*U+q.W.nx*o,y,q.W.a[1]+q.W.tz*U+q.W.nz*o,h,o,h,q.ex*s,0,q.ez*s,k,7+16*q.c); cuatro(Z,v); } }
          else if (q.t==='escalera') plano({W:q.W},(q.x-q.W.a[0])*q.W.tx+(q.z-q.W.a[1])*q.W.tz-q.a,(q.x-q.W.a[0])*q.W.tx+(q.z-q.W.a[1])*q.W.tz+q.a,.17,q.h0,.17,q.h1,15,2);
          else if (q.t==='aire') { cj(12,10,true); caja3(Z,e,q.x-q.ez*.165,q.z+q.ex*.165,q.ex,q.ez,.19,.004,q.h0+.10,q.h0+.46,5,3); }
          else if (q.t==='surtidor') { cj(12,8); caja3(Z,e,q.x,q.z,q.ex,q.ez,q.a+.01,q.b+.01,q.h0+1.05,q.h0+1.45,9,0); caja3(Z,e,q.x,q.z,q.ex,q.ez,q.a+.03,q.b+.03,q.h1-.18,q.h1+.02,12,1); }
          else if (q.t==='rotulo') { const u=(q.x-q.W.a[0])*q.W.tx+(q.z-q.W.a[1])*q.W.tz; cj(12,3,true); R.push([q,u,e]); }
          else if (q.t==='cruz') cj(3,10,true); else cj(10,0); }
      }
      // rótulos con el nombre real, pintados en un lienzo por celda
      const FONDO={2:['#5a3a22','#fbf1dc'],4:['#f4f7f7','#0f5f86'],5:['#1d4f91','#ffffff'],6:['#eef0ee','#22343c'],7:['#f3ead6','#5a3718'],8:['#1b2d5c','#f1d27a'],9:['#0f6b52','#ffffff'],10:['#b8431f','#fff6e6'],13:['#c8262a','#ffffff'],14:['#e2b21c','#1c1c1c'],15:['#1f6fae','#ffffff'],18:['#2c5b41','#f6f0da'],19:['#17465f','#ffffff']}, VIVO=[['#b3282b','#fff7e8'],['#f0b429','#3a1c08'],['#1f5f8b','#ffffff'],['#2f7a56','#ffffff'],['#fbf7ee','#8a2d1c'],['#27323a','#f3c96a'],['#e9e6dc','#1d3a4a'],['#7a2d5e','#fff1f6']];
      function pintaRotulos(R) { const c=document.createElement('canvas'), n=Math.min(R.length,32); c.width=512; c.height=64*n; const x=c.getContext('2d'); R.slice(0,n).forEach(([q],i)=>{ const [f,l]=FONDO[q.tipo]||VIVO[hs(i*7+q.n.length,q.n.charCodeAt(0)*31+q.n.charCodeAt(q.n.length-1))%VIVO.length], w=Math.min(512,Math.round(64*q.a*2/(q.h1-q.h0))); q.w=w; x.save(); x.beginPath(); x.rect(0,i*64,512,64); x.clip(); x.fillStyle=f; x.fillRect(0,i*64,w,64); x.strokeStyle=l; x.globalAlpha=.55; x.lineWidth=3; x.strokeRect(5,i*64+5,w-10,54); x.globalAlpha=1; let t=38; x.font='700 '+t+'px '+CSS_FONT; const m=x.measureText(q.n).width; if (m>w-34) { t=Math.max(15,t*(w-34)/m); x.font='700 '+t.toFixed(1)+'px '+CSS_FONT; } x.fillStyle=l; x.textAlign='center'; x.textBaseline='middle'; x.fillText(q.n,w/2,i*64+33,w-24); x.restore(); }); const t=new T.CanvasTexture(c); t.flipY=false; t.anisotropy=4; t.minFilter=T.LinearMipmapLinearFilter; return t; }
      function hace(k,l) {
        const Z=Malla(4096), R=[]; for (const e of l) construye(Z,R,e); const o={k,uso:reloj,m:null,r:null,c:new T.Vector3((l[0].cx+l.reduce((s,e)=>s+e.cx,0)/l.length)/2000,l[0].y,(l[0].cz+l.reduce((s,e)=>s+e.cz,0)/l.length)/2000)};
        if (Z.n) { const g=Z.geo(); o.m=pone(new T.Mesh(g,mEd),-1.95,[4]); o.c.copy(g.boundingSphere.center); o.m.userData.c=g.boundingSphere.center.clone(); o.m.userData.r=g.boundingSphere.radius+.02; }
        if (R.length) { const tx=pintaRotulos(R), n=Math.min(R.length,32), Q=Malla(256); R.slice(0,n).forEach(([q,u,e],i)=>{ const W=q.W, v=Q.n, ex=q.w/512, y0=(i+.02)/n, y1=(i+.98)/n; for (const [s,h,a,b] of [[-1,q.h0,0,y1],[1,q.h0,ex,y1],[-1,q.h1,0,y0],[1,q.h1,ex,y0]]) Q.v(W.a[0]+W.tx*(u+q.a*s)+W.nx*.128,e.y,W.a[1]+W.tz*(u+q.a*s)+W.nz*.128,h,a,b,W.nx,0,W.nz,e.i,8); Q.t(v,v+1,v+2); Q.t(v+2,v+1,v+3); }); const mt=material('edif.vert','edif.frag',{uEd,uEst,uRot:{value:tx}},{previo:G.mat}); defs(mt); o.r=pone(new T.Mesh(Q.geo(),mt),-1.94); o.tx=tx; }
        hechas.set(k,o); return o; }
      function tira(o) { for (const m of [o.m,o.r]) if (m) { mundo.remove(m); m.geometry.dispose(); } if (o.r) { mats.delete(o.r.material); o.r.material.dispose(); o.tx.dispose(); } hechas.delete(o.k); }
      // cada cuadro: enciende las celdas cercanas y construye como mucho una nueva
      function cuadro(now,on) {
        if (!on || !edListo) { for (const o of hechas.values()) { if (o.m) o.m.visible=false; if (o.r) o.r.visible=false; } return false; } if (!listo) reparte(); reloj++; const c=camera.position, R=NIVEL[nivel].doble ? nivel==='alta'?.46:.34 : .20, h=c.y-Math.max(0,ground(c.x,c.z))*exaggeration; let nueva=false; for (const o of hechas.values()) { if (o.m) o.m.visible=false; if (o.r) o.r.visible=false; } if (h>R) return false;
        const X=c.x*1000, Y=c.z*1000, Q=R*1000, f=[]; for (let j=Math.floor((Y-Q)/CD);j<=Math.floor((Y+Q)/CD);j++) for (let i=Math.floor((X-Q)/CD);i<=Math.floor((X+Q)/CD);i++) { const k=clave(i,j), l=por.get(k); if (!l) continue; const d=Math.hypot((i+.5)*CD-X,(j+.5)*CD-Y,h*1000); if (d>Q+48) continue; const o=hechas.get(k); if (o) { o.uso=reloj; if (o.m) o.m.visible=true; if (o.r) o.r.visible=d<190; } else { const fx=controls.target.x-c.x, fz=controls.target.z-c.z, a=((i+.5)*CD-X)*fx+((j+.5)*CD-Y)*fz; f.push([d*(a>0?1:2.2),k,l]); } }
        if (f.length) { f.sort((a,b)=>a[0]-b[0]); const t0=performance.now(); for (const [,k,l] of f) { const o=hace(k,l); if (o.r) o.r.visible=false; nueva=true; if (performance.now()-t0>3) break; } if (now-ultimaT>350 || f.length===1) { ultimaT=now; firmaS=''; } }
        if (hechas.size>110) { const v=[...hechas.values()].sort((a,b)=>a.uso-b.uso); for (const o of v.slice(0,hechas.size-90)) if (o.uso<reloj) tira(o); } return nueva; }
      return {cuadro,hechas,partes,contorno,hayRot,celda(k){ if (!listo) reparte(); return por.get(k)||[]; },sale:e=>i=>muros[(e.w0+i)*4+2]>e.al-1.4 ? .015 : e.vuelo,vacia(){ for (const o of [...hechas.values()]) tira(o); },CD,por};
    })();
    // ---- obras que no son edificios: canchas, piscinas, tanques, paneles, helipuertos, muelles, malecón, parques, reservorios
    const obrasM=[]; let obListo=false; const mOb=material('obra.vert','obra.frag',{},{previo:G.mat}), mObT=material('obra.vert','obra.frag',{},{previo:G.mat,defines:{TENDIDA:1},depthWrite:false,...mezcla}), mObP=new T.ShaderMaterial({uniforms:{...U,...M},vertexShader:COM+G['obra.vert'],fragmentShader:'varying vec4 vU; flat varying vec3 vT; void main(){ if(vT.y>9.5&&vT.y<11.5&&mod(vT.x,64.)<31.&&fract(vU.x/.12)>.2) discard; gl_FragColor=vec4(1.); }',side:T.DoubleSide});
    function haceObras() {
      obListo=true; const Z=new Map(), dado=(id,f)=>{ let o=Z.get(id); if (!o) Z.set(id,o={pos:[],n:[],u:[],t:[],k:[],ind:[],tend:f}); return o; };
      const gr=(x,z)=>ground(x/1000,z/1000);
      INF.ob.forEach((b,k)=>{ b.ix=INF.n+k;
        const P0=b.p ? Array.from({length:b.p.length/2},(_,i)=>[b.p[i*2],b.p[i*2+1]]) : null, c=b.c || [P0.reduce((s,q)=>s+q[0],0)/P0.length,P0.reduce((s,q)=>s+q[1],0)/P0.length], az=(k*.7548776662)%1, F=b.k||b.t, tend=INF.tend(b) && F!==39, id=Math.floor(c[0]/900)+','+Math.floor(c[1]/900)+(tend?'T':''), o=dado(id,tend), sol=b.sol=[];
        const v=(x,y,z,H,nx,ny,nz,a=0,e=0,W=1,L=1,s=b.s||0)=>{ o.pos.push(x/1000,y,z/1000); o.n.push(nx,ny,nz); o.u.push(a,e,W,L); o.t.push(b.t*64+F,s,az,H); o.k.push(b.ix); return o.pos.length/3-1; }, cara=(a,q,r,s)=>o.ind.push(a,q,r,r,q,s);
        const ca=Math.cos(b.a||0), sa=Math.sin(b.a||0), rec=(w,l)=>[[-w/2,-l/2],[w/2,-l/2],[w/2,l/2],[-w/2,l/2]].map(([p,q])=>[c[0]+p*ca-q*sa,c[1]+p*sa+q*ca,p,q]), pt=(p,q)=>[c[0]+p*ca-q*sa,c[1]+p*sa+q*ca];
        // losa plana: polígono a una altura, con su canto
        const losa=(pts,y,H,canto,W,L,s=b.s||0,dx=ca,dz=sa)=>{ const v0=o.pos.length/3; for (const q of pts) v(q[0],y,q[1],H,dx*.002,1,dz*.002,q[2]??q[0]-c[0],q[3]??q[1]-c[1],W,L,s); for (const t of T.ShapeUtils.triangulateShape(pts.map(q=>new T.Vector2(q[0],q[1])),[])) o.ind.push(v0+t[0],v0+t[1],v0+t[2]); if (canto) for (let i=0;i<pts.length;i++) { const a=pts[i], q=pts[(i+1)%pts.length], l=Math.hypot(q[0]-a[0],q[1]-a[1])||1, nx=-(q[1]-a[1])/l, nz=(q[0]-a[0])/l; cara(v(a[0],y,a[1],H-canto,nx,0,nz,0,0,W,L,s),v(q[0],y,q[1],H-canto,nx,0,nz,l,0,W,L,s),v(a[0],y,a[1],H,nx,0,nz,0,canto,W,L,s),v(q[0],y,q[1],H,nx,0,nz,l,canto,W,L,s)); } };
        // cuerpo de revolución: lista de [radio, altura]; la normal sale de la pendiente del perfil
        const perfil=(x,z,y,R,n,s=b.s||0)=>{ for (let j=1;j<R.length;j++) { const [r0,h0]=R[j-1], [r1,h1]=R[j], l=Math.hypot(r1-r0,h1-h0)||1, nh=(h1-h0)/l, ny=-(r1-r0)/l, v0=o.pos.length/3; for (let i=0;i<=n;i++) { const a=i/n*Math.PI*2, X=Math.cos(a), Z2=Math.sin(a); v(x+X*r0,y,z+Z2*r0,h0,X*nh,ny,Z2*nh,a*Math.max(r0,r1),h0,r0,b.h||1,s); v(x+X*r1,y,z+Z2*r1,h1,X*nh,ny,Z2*nh,a*Math.max(r0,r1),h1,r1,b.h||1,s); if (i) cara(v0+i*2-2,v0+i*2,v0+i*2-1,v0+i*2+1); } } };
        const barra=(x0,h0,z0,x1,h1,z1,y,r,s)=>{ const dx=x1-x0, dy=h1-h0, dz=z1-z0, l=Math.hypot(dx,dy,dz)||1; let ux=-dz, uz=dx; const q=Math.hypot(ux,uz); if (q<1e-3) { ux=1; uz=0; } else { ux/=q; uz/=q; } const wx=(dy*uz)/l, wy=(dz*ux-dx*uz)/l, wz=(-dy*ux)/l; const e=[[ux,0,uz],[wx,wy,wz],[-ux,0,-uz],[-wx,-wy,-wz]]; for (let i=0;i<4;i++) { const a=e[i], g=e[(i+1)%4], nx=(a[0]+g[0])*.7, ny=(a[1]+g[1])*.7, nz=(a[2]+g[2])*.7; cara(v(x0+a[0]*r,y,z0+a[2]*r,h0+a[1]*r,nx,ny,nz,0,0,1,1,s),v(x0+g[0]*r,y,z0+g[2]*r,h0+g[1]*r,nx,ny,nz,0,0,1,1,s),v(x1+a[0]*r,y,z1+a[2]*r,h1+a[1]*r,nx,ny,nz,0,l,1,1,s),v(x1+g[0]*r,y,z1+g[2]*r,h1+g[1]*r,nx,ny,nz,0,l,1,1,s)); } };
        // malla o tablero: cuatro puntos [x, altura, z] con medidas en metros
        const lona=(A,B,C,D,y,w,h,s)=>{ const e1=[B[0]-A[0],B[1]-A[1],B[2]-A[2]], e2=[C[0]-A[0],C[1]-A[1],C[2]-A[2]]; let n=[e1[1]*e2[2]-e1[2]*e2[1],e1[2]*e2[0]-e1[0]*e2[2],e1[0]*e2[1]-e1[1]*e2[0]]; const l=Math.hypot(...n)||1; n=n.map(q=>q/l); cara(v(A[0],y,A[2],A[1],...n,0,0,w,h,s),v(B[0],y,B[2],B[1],...n,w,0,w,h,s),v(C[0],y,C[2],C[1],...n,0,h,w,h,s),v(D[0],y,D[2],D[1],...n,w,h,w,h,s)); };
        const cajaO=(x,z,ux,uz,A,B,y,h0,h1,s)=>{ const px=-uz, pz=ux; for (const [nx,nz,d,w] of [[ux,uz,A,B],[px,pz,B,A],[-ux,-uz,A,B],[-px,-pz,B,A]]) { const tx=nz, tz=-nx, X=x+nx*d, Y=z+nz*d; cara(v(X-tx*w,y,Y-tz*w,h0,nx,0,nz,-w,h0,2*w,h1-h0,s),v(X+tx*w,y,Y+tz*w,h0,nx,0,nz,w,h0,2*w,h1-h0,s),v(X-tx*w,y,Y-tz*w,h1,nx,0,nz,-w,h1,2*w,h1-h0,s),v(X+tx*w,y,Y+tz*w,h1,nx,0,nz,w,h1,2*w,h1-h0,s)); } const q=[[-1,-1],[1,-1],[-1,1],[1,1]].map(([m,n])=>v(x+ux*A*m+px*B*n,y,z+uz*A*m+pz*B*n,h1,0,1,0,A*m,B*n,2*A,2*B,s)); cara(...q); };
        const poste=(q,r,h1,x={})=>sol.push({c:[q[0],q[1]],r,h0:-1,h1,...x});
        let y=-1e9, H=0; b.y0=0;
        if (F===30 || F===35) { // cancha y helipuerto: losa a nivel sobre el punto más alto de la planta
          const R=rec(b.w,b.l), alto=Math.max(gr(...c),...R.map(q=>gr(q[0],q[1]))), bajo=Math.min(...R.map(q=>gr(q[0],q[1]))); y=Math.max(alto,0); const hb=b.hb||0, ov=b.s===7 ? (()=>{ const r=b.w/2, m=b.l/2-r, q=[]; for (let i=0;i<=20;i++) { const t=Math.PI*i/20; q.push([Math.cos(t)*r,m+Math.sin(t)*r]); } for (let i=0;i<=20;i++) { const t=Math.PI+Math.PI*i/20; q.push([Math.cos(t)*r,-m+Math.sin(t)*r]); } return q.map(([p,q2])=>[...pt(p,q2),p,q2]); })() : R; H=(b.s===7?.06:.10)+hb; losa(ov,y,H,.25+(y-bajo)*4000+hb,b.w,b.l); b.y0=y; if (b.s!==7) sol.push({p:ov.map(q=>[q[0],q[1]]),h0:-40,h1:H,paso:1.1});
          if (F===30 && !hb && (b.s||0)<6) for (const g of [-1,1]) {
            if (b.s===1||b.s===5) { const e=Math.max(.45,b.l/105), gw=3.66*Math.min(1,e*1.35), gh=2.44*Math.min(1,e*1.35), qy=g*(b.l/2-1.2*Math.min(1,b.l/105*1.6)), fo=g*Math.min(1.6,gh*.62), A=pt(-gw,qy), B=pt(gw,qy), A2=pt(-gw,qy+fo), B2=pt(gw,qy+fo), At=pt(-gw,qy+fo*.4), Bt=pt(gw,qy+fo*.4), h=H+gh; barra(A[0],H,A[1],A[0],h,A[1],y,.06,9); barra(B[0],H,B[1],B[0],h,B[1],y,.06,9); barra(A[0],h,A[1],B[0],h,B[1],y,.06,9); for (const [p,q,m] of [[A,A2,At],[B,B2,Bt]]) { barra(p[0],h,p[1],m[0],h,m[1],y,.025,9); barra(m[0],h,m[1],q[0],H,q[1],y,.025,9); barra(q[0],H+.03,q[1],p[0],H+.03,p[1],y,.025,9); }
              lona([A2[0],H,A2[1]],[B2[0],H,B2[1]],[At[0],h,At[1]],[Bt[0],h,Bt[1]],y,gw*2,gh*1.15,10); lona([At[0],h,At[1]],[Bt[0],h,Bt[1]],[A[0],h,A[1]],[B[0],h,B[1]],y,gw*2,Math.abs(fo)*.4,10); lona([A[0],H,A[1]],[A2[0],H,A2[1]],[A[0],h,A[1]],[At[0],h,At[1]],y,Math.abs(fo),gh,10); lona([B[0],H,B[1]],[B2[0],H,B2[1]],[B[0],h,B[1]],[Bt[0],h,Bt[1]],y,Math.abs(fo),gh,10); poste(A,.09,h,{fino:1}); poste(B,.09,h,{fino:1}); const at=pt(0,qy+fo*.8), l2=[[-gw,qy+fo*.72],[gw,qy+fo*.72],[gw,qy+fo],[-gw,qy+fo]].map(q=>pt(...q)); sol.push({p:g>0?l2:l2.reverse(),h0:-1,h1:H+gh*.55,fino:1}); }
            if (b.s===2) { const e=Math.min(1.15,b.l/2/14.6), qy=g*Math.min(b.l/2-.6,14*e), A=pt(0,qy+g*.75), B=pt(0,qy-g*1.05); barra(A[0],H,A[1],A[0],H+3.0,A[1],y,.09,9); barra(A[0],H+3.0,A[1],B[0],H+3.42,B[1],y,.055,9); barra(A[0],H+2.2,A[1],B[0],H+3.1,B[1],y,.03,9); const q1=pt(-.9,qy-g*1.12), q2=pt(.9,qy-g*1.12), q3=pt(-.9,qy-g*1.06), q4=pt(.9,qy-g*1.06); lona([q1[0],H+2.9,q1[1]],[q2[0],H+2.9,q2[1]],[q1[0],H+3.95,q1[1]],[q2[0],H+3.95,q2[1]],y,1.8,1.05,8); lona([q3[0],H+2.9,q3[1]],[q4[0],H+2.9,q4[1]],[q3[0],H+3.95,q3[1]],[q4[0],H+3.95,q4[1]],y,1.8,1.05,12); const ar=pt(0,qy-g*1.40); let an=null; for (let i=0;i<=12;i++) { const t=i/12*Math.PI*2, q=[ar[0]+Math.cos(t)*.23,ar[1]+Math.sin(t)*.23]; if (an) barra(an[0],H+3.05,an[1],q[0],H+3.05,q[1],y,.012,13); an=q; } poste(A,.15,H+3.1,{fino:1}); } }
          if (F===30 && !hb && (b.s===3||b.s===4)) { const w=Math.min(b.w/2-.3,b.s===3?6.4:5), A=pt(-w,0), B=pt(w,0), h1=b.s===3?1.0:2.43, h0=b.s===3?.02:1.43; barra(A[0],H,A[1],A[0],H+h1+.05,A[1],y,.05,9); barra(B[0],H,B[1],B[0],H+h1+.05,B[1],y,.05,9); lona([A[0],H+h0,A[1]],[B[0],H+h0,B[1]],[A[0],H+h1,A[1]],[B[0],H+h1,B[1]],y,2*w,h1-h0,11); const N=[[-w,-.06],[w,-.06],[w,.06],[-w,.06]].map(q=>pt(...q)); sol.push({p:N,h0:b.s===3?-1:H+h0,h1:H+h1,fino:1}); poste(A,.08,H+h1,{fino:1}); poste(B,.08,H+h1,{fino:1}); } }
        else if (F===32) { const h=b.hb||0; y=Math.max(...P0.map(q=>gr(q[0],q[1])),gr(...c),0); b.y0=y; const gx=q=>{ const l=Math.hypot(q[0]-c[0],q[1]-c[1])||1, k2=(l+.45)/l; return [c[0]+(q[0]-c[0])*k2,c[1]+(q[1]-c[1])*k2]; }, fu=P0.map(gx); losa(fu,y,h+.16,h?.36:1.0,1,1,1); losa(P0,y,h+.165,0,1,1,0); H=h+.16; sol.push({p:fu,h0:h?h-.2:-3,h1:H,paso:.9,pozo:{p:P0,h:h>1?h-.05:H-1.32,agua:H}}); }
        else if (F===33) { const bh=b.h??(b.t===40?(b.r>5?9:6):2), r=b.r, h=b.hb||0, chico=r<1.6&&b.t!==40, s=b.s===2&&chico?4:b.s||0; b.h=bh; y=b.yb!==undefined?b.yb:Math.max(gr(...c),0); b.y0=y; const n=r>3?40:chico?18:26, t=h+bh; H=t; let base=h-(h?.02:.6);
          if (chico) { const cu=bh*.80; perfil(c[0],c[1],y,[[r,base],[r,h+cu],[r*.97,h+cu+(bh-cu)*.30],[r*.80,h+cu+(bh-cu)*.62],[r*.42,h+cu+(bh-cu)*.84],[r*.30,h+cu+(bh-cu)*.86]],n,s); perfil(c[0],c[1],y,[[Math.min(.30,r*.42),h+cu+(bh-cu)*.80],[Math.min(.30,r*.42),t+.03],[.001,t+.06]],n,5); }
          else if (b.s===3||b.t===40) { perfil(c[0],c[1],y,[[r,base],[r,t],[r+.05,t],[r+.05,t+.06],[.4,t+r*.13]],n,3); perfil(c[0],c[1],y,[[.4,t+r*.13-.05],[.4,t+r*.13+.3],[.001,t+r*.13+.34]],12,3); }
          else { perfil(c[0],c[1],y,[[r+.12,base],[r+.12,h+.18],[r,h+.18],[r,t-.16],[r+.10,t-.16],[r+.10,t],[.35,t+r*.05]],n,2); cajaO(c[0]+r*.45,c[1],1,0,.42,.42,y,t,t+r*.05+.22,2); }
          if (h>2.5 && b.torre) for (const [i,j] of [[-1,-1],[1,-1],[1,1],[-1,1]]) { barra(c[0]+i*r*.8,-1,c[1]+j*r*.8,c[0]+i*r*.7,h,c[1]+j*r*.7,y,.09,2); poste([c[0]+i*r*.75,c[1]+j*r*.75],.12,h,{fino:1}); }
          if (!chico && bh>2) { const X=c[0]+r+.16, q=[c[0]+r+.02,c[1]]; for (const g of [-.22,.22]) barra(X,h-.2,q[1]+g,X,t+.9,q[1]+g,y,.022,9); for (let i=0;i<=(bh+.6)/.32;i++) barra(X,h+i*.32,q[1]-.22,X,h+i*.32,q[1]+.22,y,.014,9); }
          // la tapa no es plana: se pisa el domo, el cono o la losa con caída
          const D=bh*.20, met=b.s===3||b.t===40, m3=Math.min(.30,r*.42), CA=chico ? [[r,0],[r*.97,D*.30],[r*.80,D*.62],[r*.42,D*.84],[m3,D*.86],[m3,D+.03],[0,D+.06]] : met ? [[r+.05,0],[.4,r*.13-.06],[.4,r*.13+.24],[0,r*.13+.28]] : [[r+.10,0],[.35,r*.05],[0,r*.05]], domo=l=>{ let u=0; for (let i=1;i<CA.length;i++) { const [a,p]=CA[i-1], [e,q]=CA[i]; if (l<=a && l>=e) u=Math.max(u,a-e>1e-4 ? p+(q-p)*(a-l)/(a-e) : Math.max(p,q)); } return u; };
          sol.push({c,r:r+(chico?0:.10),h0:h?h-.05:-3,h1:chico?t-D:met?t+.06:t,domo}); if (!chico && !met) { const X=c[0]+r*.45, Z=c[1], q=.42; sol.push({p:[[X-q,Z-q],[X+q,Z-q],[X+q,Z+q],[X-q,Z+q]],h0:t-.1,h1:t+r*.05+.22}); } }
        else if (F===34) { // panel: módulo inclinado con marco, sobre el techo o en el suelo
          y=Math.max(gr(...c),0); b.y0=y; const h=(b.hb||0)+.18, inc=b.inc??.10, R=rec(b.w,b.l), H2=q=>h+(q[3]+b.l/2)*Math.sin(inc), nx=sa*Math.sin(inc), nz=-ca*Math.sin(inc), i0=R.map(q=>v(q[0],y,q[1],H2(q),nx,Math.cos(inc),nz,q[2]+b.w/2,q[3]+b.l/2,b.w,b.l,0)); o.ind.push(i0[0],i0[1],i0[2],i0[0],i0[2],i0[3]); for (let i=0;i<4;i++) { const A=R[i], B=R[(i+1)%4], l=Math.hypot(B[0]-A[0],B[1]-A[1]), mx=-(B[1]-A[1])/l, mz=(B[0]-A[0])/l; cara(v(A[0],y,A[1],H2(A)-.045,mx,0,mz,0,0,1,1,1),v(B[0],y,B[1],H2(B)-.045,mx,0,mz,l,0,1,1,1),v(A[0],y,A[1],H2(A),mx,0,mz,0,.045,1,1,1),v(B[0],y,B[1],H2(B),mx,0,mz,l,.045,1,1,1)); } const np=Math.max(1,Math.round(b.w/(b.hb?2.6:6))); for (let i=0;i<=np;i++) { const q=(-b.w/2+.15)+(b.w-.3)*i/np; for (const e of [.8,.2]) { const w2=pt(q,b.l*(e-.5)); barra(w2[0],b.hb?h-.2:-.6,w2[1],w2[0],h+e*b.l*Math.sin(inc)-.03,w2[1],y,b.hb?.02:.05,1); if (!b.hb) poste(w2,.08,h+e*b.l*Math.sin(inc),{fino:1}); } } H=h+b.l*Math.sin(inc); sol.push({p:R.map(q=>[q[0],q[1]]),h0:h-.06,h1:H,techo:(x,z)=>h+(-(x-c[0])*sa+(z-c[1])*ca+b.l/2)*Math.sin(inc),paso:.75}); }
        else if (F===36) { // muelle: tablero a cota fija sobre pilotes
          y=0; b.y0=0; const alt=b.h||1.8, W=b.w||3; if (!b.a) { let m=0; for (let i=0;i<P0.length;i++) { const q=P0[(i+1)%P0.length], l=Math.hypot(q[0]-P0[i][0],q[1]-P0[i][1]); if (l>m) { m=l; b.a=Math.atan2(q[1]-P0[i][1],q[0]-P0[i][0]); } } } const k1=Math.cos(b.a), k2=Math.sin(b.a); losa(P0.map(q=>[q[0],q[1],(q[0]-c[0])*k1+(q[1]-c[1])*k2,-(q[0]-c[0])*k2+(q[1]-c[1])*k1]),y,alt,.38,W,W,b.s||0,k1,k2); H=alt; sol.push({p:P0,h0:alt-.40,h1:alt,paso:1.6});
          for (let i=0;i<P0.length;i++) { const a=P0[i], q=P0[(i+1)%P0.length], l=Math.hypot(q[0]-a[0],q[1]-a[1]), n=Math.max(1,Math.round(l/5)); for (let j=0;j<n;j++) { const x=a[0]+(q[0]-a[0])*j/n, z=a[1]+(q[1]-a[1])*j/n, d=Math.max(1,Math.hypot(c[0]-x,c[1]-z)), xi=x+(c[0]-x)*Math.min(.12,.35/d), zi=z+(c[1]-z)*Math.min(.12,.35/d); if (gr(x,z)*1000<alt-.4) { perfil(xi,zi,y,[[.16,-2.5],[.16,alt-.3]],8,1.5+(b.s===1?1:0)); poste([xi,zi],.18,alt-.35,{fino:1}); } } } }
        else if (F===44) { // aerogenerador: torre cónica, góndola y tres aspas que gira el sombreador
          y=Math.max(gr(...c),0); b.y0=y; const hh=b.h||50, R2=b.r||28.5, ax=.7071, az2=.7071; perfil(c[0],c[1],y,[[3.2,-1],[3.2,.35],[1.78,.36],[1.75,.5],[1.05,hh-1.3]],28,0); lona([c[0]-.5,.36,c[1]+1.80],[c[0]+.5,.36,c[1]+1.80],[c[0]-.5,2.5,c[1]+1.80],[c[0]+.5,2.5,c[1]+1.80],y,1,2.14,3); b.h=hh; b.r=R2;
          barra(c[0]-ax*4.6,hh,c[1]-az2*4.6,c[0]+ax*2.6,hh,c[1]+az2*2.6,y,2.0,0); barra(c[0]+ax*2.6,hh,c[1]+az2*2.6,c[0]+ax*4.3,hh,c[1]+az2*4.3,y,1.25,0); sol.push({c,r:3.2,h0:-3,h1:.35,paso:.6},{c,r:1.75,r1:1.05,h0:-3,h1:hh-1.2},{p:[[-4.6,-1.35],[2.6,-1.35],[2.6,1.35],[-4.6,1.35]].map(([p,q])=>[c[0]+p*ax-q*az2,c[1]+p*az2+q*ax]),h0:hh-1.35,h1:hh+1.95});
          const hx=c[0]+ax*3.5, hz=c[1]+az2*3.5; for (let k2=0;k2<3;k2++) { const a=k2*2.0944, ca2=Math.cos(a), sa2=Math.sin(a); let ant=-1; for (let i=0;i<=9;i++) { const q=i/9, ro=.6+q*(R2-.6), an=(q<.16?1.1+q*8:2.4-1.95*(q-.16)/.84)*.5, A=[ro*ca2+an*.45*sa2,ro*sa2-an*.45*ca2], B=[ro*ca2-an*1.55*sa2,ro*sa2+an*1.55*ca2], w0=v(hx,y,hz,hh,ax,0,az2,A[0],A[1],1,1,2); v(hx,y,hz,hh,ax,0,az2,B[0],B[1],1,1,2); if (ant>=0) cara(ant,ant+1,w0,w0+1); ant=w0; } } H=hh+R2; }
        else if (F===45) { // antena: torre de celosía sobre zapata
          y=Math.max(gr(...c),0); b.y0=y; const hh=b.h||24, w0=Math.min(2,Math.max(.55,hh*.045)), w1=.24, n=Math.max(4,Math.round(hh/(w0*2+1.1))), e4=[[-1,-1],[1,-1],[1,1],[-1,1]], an=q=>w0+(w1-w0)*q; for (const [i,j] of e4) { barra(c[0]+i*w0,-.5,c[1]+j*w0,c[0]+i*w1,hh,c[1]+j*w1,y,.075,0); cajaO(c[0]+i*w0,c[1]+j*w0,1,0,.32,.32,y,-1,.28,4); }
          for (let k2=1;k2<=n;k2++) { const q=k2/n, p0=(k2-1)/n, a=an(q), a0=an(p0); e4.forEach(([i,j],m)=>{ const [i2,j2]=e4[(m+1)%4]; barra(c[0]+i*a,hh*q,c[1]+j*a,c[0]+i2*a,hh*q,c[1]+j2*a,y,.035,0); const inv=k2%2; barra(c[0]+(inv?i:i2)*a0,hh*p0,c[1]+(inv?j:j2)*a0,c[0]+(inv?i2:i)*a,hh*q,c[1]+(inv?j2:j)*a,y,.03,0); }); }
          barra(c[0],hh,c[1],c[0],hh+2.6,c[1],y,.035,0); for (const [k2,q] of [[0,.93],[1,.86],[2,.80]]) { const a=k2*2.1+az*6, d=an(q)+.35; barra(c[0]+Math.cos(a)*d,hh*q-.9,c[1]+Math.sin(a)*d,c[0]+Math.cos(a)*d,hh*q+.9,c[1]+Math.sin(a)*d,y,.17,3); } H=hh+2.6; sol.push({c,r:w0*1.12,r1:w1*1.2,h0:-1,h1:hh}); b.h=hh; }
        else { // superficies tendidas sobre el terreno: se parten para seguir el relieve
          let tri=T.ShapeUtils.triangulateShape(P0.map(q=>new T.Vector2(q[0],q[1])),[]).map(t=>t.map(i=>P0[i])); const agua2=F===39; let r1=1, r2=0; { let m=0; for (let i=0;i<P0.length;i++) { const q=P0[(i+1)%P0.length], l=Math.hypot(q[0]-P0[i][0],q[1]-P0[i][1]); if (l>m) { m=l; r1=(q[0]-P0[i][0])/l; r2=(q[1]-P0[i][1])/l; } } } let WW=1, LL=1; for (const q of P0) { WW=Math.max(WW,Math.abs(-(q[0]-c[0])*r2+(q[1]-c[1])*r1)*2); LL=Math.max(LL,Math.abs((q[0]-c[0])*r1+(q[1]-c[1])*r2)*2); } if (agua2) { const hs2=P0.map(q=>gr(q[0],q[1])).sort((m,n)=>m-n); y=b.nivel=Math.max(0,hs2[Math.floor(hs2.length*.35)],lleno(P0)); }
          for (let pas=0;pas<8 && !agua2;pas++) { let hubo=false; const s2=[]; for (const [A,B,C1] of tri) { const l=[Math.hypot(A[0]-B[0],A[1]-B[1]),Math.hypot(B[0]-C1[0],B[1]-C1[1]),Math.hypot(C1[0]-A[0],C1[1]-A[1])], m=Math.max(...l); if (m<9) { s2.push([A,B,C1]); continue; } hubo=true; const i=l.indexOf(m), [p,q,r]=i===0?[A,B,C1]:i===1?[B,C1,A]:[C1,A,B], e=[(p[0]+q[0])/2,(p[1]+q[1])/2]; s2.push([p,e,r],[e,q,r]); } tri=s2; if (!hubo) break; }
          const ya=new Map(); for (const t of tri) for (const q of t) { const k3=Math.round(q[0]*20)+'_'+Math.round(q[1]*20); let i=ya.get(k3); if (i===undefined) { const g=agua2?y:Math.max(0,gr(q[0],q[1])); i=v(q[0],g,q[1],.12,-r2*.002,1,r1*.002,-(q[0]-c[0])*r2+(q[1]-c[1])*r1,(q[0]-c[0])*r1+(q[1]-c[1])*r2,WW,LL); ya.set(k3,i); } o.ind.push(i); } b.y0=Math.max(0,gr(...c)); H=.2;
          if (F===42) tumbas(b,P0,c,r1,r2,sol); if (agua2) dique(b,P0,c,sol); }
        b.i=k; b.cc=c; b.H=H;
      });
      // nivel que cubre el fondo de un reservorio: casi toda la planta queda bajo el agua
      function lleno(P) { let a=1e9,b=1e9,c=-1e9,d=-1e9; for (const [x,z] of P) { a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); } const h=[], N=26; for (let i=0;i<N;i++) for (let j=0;j<N;j++) { const x=a+(c-a)*(i+.5)/N, z=b+(d-b)*(j+.5)/N; let r=false; for (let m=0,n=P.length-1;m<P.length;n=m++) { const p=P[m], q=P[n]; if ((p[1]>z)!==(q[1]>z) && x<(q[0]-p[0])*(z-p[1])/(q[1]-p[1])+p[0]) r=!r; } if (r) h.push(gr(x,z)); } h.sort((m,n)=>m-n); return h.length ? h[Math.floor(h.length*.97)]-.00007 : 0; }
      // bordo de reservorios y lagunas: corona de 60 cm y talud hasta el terreno; de hormigón en las plantas de tratamiento y de tierra en el resto
      function dique(b,P0,c,sol) {
        const o=dado(Math.floor(c[0]/900)+','+Math.floor(c[1]/900),false), y=b.nivel, conc=b.t!==39, F=conc?36:47, s=conc?1:0, az=((c[0]*.37)%1+1)%1, HC=.36, CO=conc?.35:.8, alt=(x,z)=>(gr(x,z)-y)*1000, A=P0.reduce((m,q,i)=>{ const w=P0[(i+1)%P0.length]; return m+q[0]*w[1]-w[0]*q[1]; },0)>0?1:-1;
        const nor=(a,q)=>{ const l=Math.hypot(q[0]-a[0],q[1]-a[1])||1; return [(q[1]-a[1])/l*A,-(q[0]-a[0])/l*A]; }, P=[], M=[], m0=P0.length;
        P0.forEach((q,i)=>{ const g=P0[(i+1)%m0], a=nor(P0[(i+m0-1)%m0],q), w=nor(q,g), k=Math.max(.45,1+a[0]*w[0]+a[1]*w[1]); P.push(q); M.push([(a[0]+w[0])/k,(a[1]+w[1])/k]); const l=Math.hypot(g[0]-q[0],g[1]-q[1]), t=Math.ceil(l/4); for (let j=1;j<t;j++) { P.push([q[0]+(g[0]-q[0])*j/t,q[1]+(g[1]-q[1])*j/t]); M.push(w); } });
        const n=P.length, C=P.map((q,i)=>[q[0]+M[i][0]*CO,q[1]+M[i][1]*CO]), B=P.map((q,i)=>{ let d=.6; const x=()=>q[0]+M[i][0]*(CO+d), z=()=>q[1]+M[i][1]*(CO+d); for (let j=0;j<4;j++) d=Math.max(.25,Math.min(6,(HC-alt(x(),z()))*(conc?.25:1.6))); return [x(),z(),Math.min(HC,alt(x(),z())-.15)]; });
        const v=(q,H,nx,ny,nz,a,e)=>{ o.pos.push(q[0]/1000,y,q[1]/1000); o.n.push(nx,ny,nz); o.u.push(a,e,1,1); o.t.push(b.t*64+F,s,az,H); o.k.push(b.ix); return o.pos.length/3-1; }, cara=(a,q,r,w)=>o.ind.push(a,q,r,r,q,w); let L=0;
        for (let i=0;i<n;i++) { const j=(i+1)%n, a=P[i], q=P[j], l=Math.hypot(q[0]-a[0],q[1]-a[1])||1, ux=(q[0]-a[0])/l, uz=(q[1]-a[1])/l, [nx,nz]=nor(a,q), L1=L+l, h=HC-(B[i][2]+B[j][2])/2, w=Math.max(.2,(B[i][0]-C[i][0])*nx+(B[i][1]-C[i][1])*nz), k=Math.hypot(h,w)||1;
          cara(v(a,-.6,-nx,0,-nz,L,0),v(q,-.6,-nx,0,-nz,L1,0),v(a,HC,-nx,0,-nz,L,1),v(q,HC,-nx,0,-nz,L1,1)); cara(v(a,HC,ux*.002,1,uz*.002,L,0),v(q,HC,ux*.002,1,uz*.002,L1,0),v(C[i],HC,ux*.002,1,uz*.002,L,CO),v(C[j],HC,ux*.002,1,uz*.002,L1,CO)); cara(v(C[i],HC,nx*h/k,w/k,nz*h/k,L,CO),v(C[j],HC,nx*h/k,w/k,nz*h/k,L1,CO),v(B[i],B[i][2],nx*h/k,w/k,nz*h/k,L,CO+k),v(B[j],B[j][2],nx*h/k,w/k,nz*h/k,L1,CO+k)); L=L1;
          const D=(m,r)=>Math.max(.1,(m[0]-r[0])*nx+(m[1]-r[1])*nz), c0=C[i], b0=B[i], b1=B[j], D0=D(b0,c0), D1=D(b1,C[j]); sol.push({y,p:[a,q,C[j],c0],h0:-6,h1:HC,paso:.6}); if (h>.05) sol.push({y,p:[c0,C[j],[b1[0],b1[1]],[b0[0],b0[1]]],h0:-6,h1:HC,paso:conc?undefined:.6,techo:(x,z)=>{ const t=Math.max(0,Math.min(1,((x-c0[0])*ux+(z-c0[1])*uz)/l)), d=((x-c0[0])*nx+(z-c0[1])*nz)/(D0+(D1-D0)*t); return HC+(b0[2]+(b1[2]-b0[2])*t-HC)*Math.max(0,Math.min(1,d)); }}); }
      }
      // bóvedas del cementerio: hileras blancas orientadas con el lado mayor del predio
      function tumbas(b,P,c,ux,uz,sol) {
        const o=dado(Math.floor(c[0]/900)+','+Math.floor(c[1]/900),false), px=-uz, pz=ux; let R=0; for (const q of P) R=Math.max(R,Math.hypot(q[0]-c[0],q[1]-c[1])); const mete=(x,z,y,A,B,h0,h1,s,az)=>{ const w=(X,Z2,h,nx,ny,nz,a,e)=>{ o.pos.push(X/1000,y,Z2/1000); o.n.push(nx,ny,nz); o.u.push(a,e,A*2,B*2); o.t.push(b.t*64+43,s,az,h); o.k.push(b.ix); return o.pos.length/3-1; }, q4=(a,b2,d,e)=>o.ind.push(a,b2,d,d,b2,e); for (const [nx,nz,d,l] of [[ux,uz,A,B],[px,pz,B,A],[-ux,-uz,A,B],[-px,-pz,B,A]]) { const tx=nz, tz=-nx, X=x+nx*d, Y=z+nz*d; q4(w(X-tx*l,Y-tz*l,h0,nx,0,nz,0,h0),w(X+tx*l,Y+tz*l,h0,nx,0,nz,2*l,h0),w(X-tx*l,Y-tz*l,h1,nx,0,nz,0,h1),w(X+tx*l,Y+tz*l,h1,nx,0,nz,2*l,h1)); } q4(...[[-1,-1],[1,-1],[-1,1],[1,1]].map(([m,n])=>w(x+ux*A*m+px*B*n,z+uz*A*m+pz*B*n,h1,0,1,0,A*m,B*n))); };
        for (let i=-Math.ceil(R/3.0);i<=R/3.0;i++) for (let j=-Math.ceil(R/1.75);j<=R/1.75;j++) { if (j%9===0) continue; const h=azarI(i,j,41), x=c[0]+ux*i*3.0+px*j*1.75, z=c[1]+uz*i*3.0+pz*j*1.75; if (h>.72 || ![[-1.2,-.6],[1.2,-.6],[1.2,.6],[-1.2,.6]].every(([m,n])=>dentroP(P,x+ux*m+px*n,z+uz*m+pz*n))) continue; const y=Math.max(0,gr(x,z)), a=azarI(i,j,42), al=h<.16?1.75:.42+.38*a, s=Math.floor(a*4.99); mete(x,z,y,1.05,.48,-.3,al,s,a); if (h>.16) { mete(x-ux*.98,z-uz*.98,y,.07,.40,al-.05,al+.62,s,a); mete(x-ux*.98,z-uz*.98,y,.05,.05,al+.6,al+1.05,5,a); mete(x-ux*.98,z-uz*.98,y,.05,.20,al+.80,al+.89,5,a); } sol.push({p:[[-1.05,-.48],[1.05,-.48],[1.05,.48],[-1.05,.48]].map(([m,n])=>[x+ux*m+px*n,z+uz*m+pz*n]),y,h0:-1,h1:al}); } }
      for (const o of Z.values()) { if (!o.pos.length) continue; const g=new T.BufferGeometry(), at=(n,d,k)=>g.setAttribute(n,new T.Float32BufferAttribute(d,k)); at('position',o.pos,3); at('aN',o.n,3); at('aU',o.u,4); at('aT',o.t,4); at('aK',o.k,1); g.setIndex(o.ind); g.computeBoundingSphere(); const m=pone(new T.Mesh(g,o.tend?mObT:mOb),o.tend?-6.4:-1.9,o.tend?[]:[3,4]); m.userData.c=g.boundingSphere.center.clone(); m.userData.r=g.boundingSphere.radius+.03; m.userData.tend=o.tend; obrasM.push(m); }
    }
    // ---- vegetación: cada árbol nace de una cuadrícula fija; de lejos se dibuja una fracción anidada con ejemplares mayores
    const hojas=(()=>{
      const c=document.createElement('canvas'); c.width=c.height=1024; const x=c.getContext('2d'); let s=7; const r=()=>(s=(s*16807)%2147483647)/2147483647;
      const hoja=(px,py,a,l,w,cl)=>{ x.save(); x.translate(px,py); x.rotate(a); x.beginPath(); x.moveTo(-l,0); x.quadraticCurveTo(0,-w,l,0); x.quadraticCurveTo(0,w,-l,0); const n=()=>Math.round(128+(r()-.5)*150); x.fillStyle='rgb('+n()+','+Math.round(cl)+','+n()+')'; x.fill(); x.restore(); };
      const manojo=(ox,oy,n,l,w,R,cl0,cl1)=>{ x.save(); x.beginPath(); x.rect(ox,oy,512,512); x.clip(); const f1=r()*6, f2=r()*6; for (let i=0;i<n;i++) { const a=r()*6.283, d=Math.pow(r(),.60)*R*(.70+.20*Math.sin(a*3+f1)+.12*Math.sin(a*5+f2)); hoja(ox+256+Math.cos(a)*d,oy+256+Math.sin(a)*d,a+(r()-.5)*1.7,l*(.6+.8*r()),w*(.6+.8*r()),cl0+(cl1-cl0)*(i/n)*(.6+.4*r())); } x.restore(); };
      manojo(0,0,1500,17,7,222,60,228); manojo(512,0,1100,14,5,226,76,230); manojo(512,512,1500,16,6,224,54,212);
      // Opuntia: palas ovaladas que se ramifican desde la base
      const pala=(px,py,a,l)=>{ x.save(); x.translate(512*0+px,512+py); x.rotate(a); x.beginPath(); x.ellipse(0,-l*.5,l*.30,l*.52,0,0,7); const g=x.createLinearGradient(-l*.3,0,l*.3,0); g.addColorStop(0,'rgb(70,120,120)'); g.addColorStop(.55,'rgb(128,205,150)'); g.addColorStop(1,'rgb(190,120,128)'); x.fillStyle=g; x.fill(); x.restore(); return [px+Math.sin(a)*l*.95,py-Math.cos(a)*l*.95]; };
      const rama=(px,py,a,l,n)=>{ if (!n) return; const [u,v]=pala(px,py,a,l); rama(u,v,a+.25+r()*.5,l*.84,n-1); rama(u,v,a-.3-r()*.5,l*.8,n-1); }; x.fillStyle='rgb(128,110,128)'; x.fillRect(244,512+330,24,170); rama(256,350,-.12,120,4); rama(256,370,.75,95,3); rama(256,370,-.85,92,3);
      const t=new T.CanvasTexture(c); t.flipY=false; t.anisotropy=4; return t;
    })();
    const CELDA=.0072, LOD=[{q:0,k:1,manojos:38,cap:7000,min:.17,max:.5,f:1,t:.66},{q:1,k:2,manojos:15,cap:14000,min:.5,max:1.75,f:1.42,t:.86},{q:2,k:4,manojos:6,cap:26000,min:1.75,max:5.4,f:2.35,t:1.12},{q:0,k:1,manojos:150,cap:460,min:0,max:.05,f:1,t:.40,madera:1},{q:0,k:1,manojos:84,cap:2600,min:.05,max:.17,f:1,t:.50,medio:1}];
    const cercanos=new Set(), tarde=m=>{ cercanos.add(m); return m; }; const mArb=material('arbol.vert','arbol.frag',{uHojas:n1(hojas),uOjo:{value:camera.position},uProf:n1(0)},{...mezcla}), mArbP=material('arbol.vert','arbol.frag',{uHojas:n1(hojas),uOjo:v3(),uProf:n1(-.0012)},{defines:{PROFUNDIDAD:1}}), mArb2=tarde(material('arbol.vert','arbol.frag',{uHojas:n1(hojas),uOjo:{value:camera.position},uProf:n1(0)},{...mezcla,defines:{MADERA:1}})), mArbP2=tarde(material('arbol.vert','arbol.frag',{uHojas:n1(hojas),uOjo:v3(),uProf:n1(-.0012)},{defines:{PROFUNDIDAD:1,MADERA:1}}));
    const bosques=LOD.map(({manojos,cap,t:tam,q,madera},q0)=>{
      const g=new T.InstancedBufferGeometry(), c=[], e=[], ind=[], p=[]; let s=11+q0*7; const r=()=>(s=(s*16807)%2147483647)/2147483647;
      for (let i=0;i<manojos;i++) { const y=1-2*(i+.5)/manojos, a=i*2.39996, h=Math.sqrt(Math.max(0,1-y*y)), f=q===2?.66:madera?.42+.60*Math.sqrt(r()):.60+.40*r(), Y=Math.max(-.55,y*.95), b=c.length/3; for (const [u,v] of [[-1,-1],[1,-1],[-1,1],[1,1]]) { p.push(0,0,0); c.push(Math.cos(a)*h*f,Y,Math.sin(a)*h*f); e.push(u*tam,v*tam); } ind.push(b,b+1,b+2,b+2,b+1,b+3); }
      if (madera) { // tronco de 9 caras y siete ramas que abren la copa
        const n=9; for (let j=0;j<=5;j++) for (let i=0;i<n;i++) { const a=i/n*6.2832; p.push(0,0,0); c.push(Math.cos(a),-3,Math.sin(a)); e.push(1,j/5); if (j) { const b=c.length/3-1, d=i?b-1:b+n-1; ind.push(b,d,b-n,b-n,d,d-n); } }
        for (let k=0;k<7;k++) { const a=k*2.39996+.4, z=r()*2-1, n2=5; for (let j=0;j<=3;j++) for (let i=0;i<n2;i++) { p.push(0,0,0); c.push(Math.cos(a),-5.05-i/n2*.9,Math.sin(a)); e.push(j/3,z); if (j) { const b=c.length/3-1, d=i?b-1:b+n2-1; ind.push(b,d,b-n2,b-n2,d,d-n2); } } }
      } else if (q<2) { const b=c.length/3; for (const [u,v] of [[-1,0],[1,0],[-1,1],[1,1]]) { p.push(0,0,0); c.push(0,-2,0); e.push(u,v); } ind.push(b,b+1,b+2,b+2,b+1,b+3); }
      g.setAttribute('position',new T.Float32BufferAttribute(p,3)); g.setAttribute('aC',new T.Float32BufferAttribute(c,3)); g.setAttribute('aQ',new T.Float32BufferAttribute(e,2)); g.setIndex(ind);
      const I=new T.InstancedBufferAttribute(new Float32Array(cap*4),4).setUsage(T.DynamicDrawUsage), J=new T.InstancedBufferAttribute(new Float32Array(cap*4),4).setUsage(T.DynamicDrawUsage); g.setAttribute('aI',I); g.setAttribute('aJ',J); g.maxInstancedCount=0;
      const m=pone(new T.Mesh(g,madera?mArb2:mArb),-1+q0*.1,[4]); m.visible=false; return {m,g,I,J,n:0,real:madera?mArb2:mArb,prof:madera?mArbP2:mArbP};
    });
    const tunas=(()=>{ // un tronco y palas ovaladas que se ramifican, con su grosor
      const P=[],N=[],A=[],I=[]; let s=19; const r=()=>(s=(s*16807)%2147483647)/2147483647, m=new T.Matrix4(), v=new T.Vector3(), u=new T.Vector3(), nm=new T.Matrix3();
      const mete=(g,mat,cl,parte)=>{ const b=P.length/3, p=g.attributes.position, n=g.attributes.normal; nm.getNormalMatrix(mat); for (let i=0;i<p.count;i++) { v.fromBufferAttribute(p,i).applyMatrix4(mat); u.fromBufferAttribute(n,i).applyMatrix3(nm).normalize(); P.push(v.x,v.y,v.z); N.push(u.x,u.y,u.z); A.push(cl,parte,r(),0); } for (const i of g.index.array) I.push(b+i); };
      const tr=new T.CylinderBufferGeometry(.024,.036,.46,8,3); mete(tr,new T.Matrix4().makeTranslation(0,.23,0),.5,1);
      const pala=new T.SphereBufferGeometry(1,8,6), q=new T.Quaternion(), e=new T.Euler(), pos=new T.Vector3(), esc=new T.Vector3();
      const rama=(x,y,z,ax,az,ry,l,n)=>{ e.set(ax,ry,az,'YXZ'); q.setFromEuler(e); const d=new T.Vector3(0,1,0).applyQuaternion(q); pos.set(x,y,z).addScaledVector(d,l*.5); esc.set(l*.34,l*.54,l*.075); m.compose(pos,q,esc); mete(pala,m,Math.min(1,.35+y*.75+r()*.2),0); if (!n) return; const k=n>1?2+(r()<.45?1:0):r()<.8?1:2, X=x+d.x*l*.94, Y=y+d.y*l*.94, Z=z+d.z*l*.94; for (let i=0;i<k;i++) rama(X,Y,Z,ax*.5+(r()-.5)*1.15,az*.6+(i-(k-1)/2)*.75+(r()-.5)*.4,ry+(r()-.5)*2.2,l*(.80+.12*r()),n-1); };
      for (let i=0;i<4;i++) rama((r()-.5)*.02,.43-.05*(i%2),(r()-.5)*.02,.45+.35*r(),(r()-.5)*.4,i*1.571+r()*.7,.150,3);
      const g=new T.InstancedBufferGeometry(), cap=140; g.setAttribute('position',new T.Float32BufferAttribute(P,3)); g.setAttribute('normal',new T.Float32BufferAttribute(N,3)); g.setAttribute('aP',new T.Float32BufferAttribute(A,4)); g.setIndex(I); const Ia=new T.InstancedBufferAttribute(new Float32Array(cap*4),4).setUsage(T.DynamicDrawUsage), J=new T.InstancedBufferAttribute(new Float32Array(cap*4),4).setUsage(T.DynamicDrawUsage); g.setAttribute('aI',Ia); g.setAttribute('aJ',J); g.maxInstancedCount=0; const mt=tarde(material('tuna.vert','tuna.frag',{})), mp=new T.ShaderMaterial({uniforms:{...U,...M},vertexShader:COM+G['tuna.vert'],fragmentShader:'void main(){ gl_FragColor=vec4(1.); }',side:T.DoubleSide}); const o=pone(new T.Mesh(g,mt),-.95,[4]); o.visible=false; return {m:o,g,I:Ia,J,n:0,cap,real:mt,prof:mp};
    })();
    // calzadas, edificios y cauces no llevan árboles encima
    const PASO=.003, losas=new Map(), cauces=new Map(); let ocupListo=false;
    function marca(mapa,x,z,r) { const i0=Math.floor((x-r)/PASO), i1=Math.floor((x+r)/PASO), j0=Math.floor((z-r)/PASO), j1=Math.floor((z+r)/PASO); for (let j=j0;j<=j1;j++) for (let i=i0;i<=i1;i++) { const k=(j>>6)*65536+(i>>6); let t=mapa.get(k); if (!t) mapa.set(k,t=new Uint8Array(4096)); t[(j&63)*64+(i&63)]=1; } }
    const libre=(x,z)=>{ const i=Math.floor(x/PASO), j=Math.floor(z/PASO), k=(j>>6)*65536+(i>>6), c=(j&63)*64+(i&63); return !(losas.get(k)?.[c]) && !(cauces.get(k)?.[c]); };
    function traza(mapa,p,r) { for (let i=2;i<p.length;i+=2) { const ax=p[i-2]/1000, az=p[i-1]/1000, bx=p[i]/1000, bz=p[i+1]/1000, n=Math.ceil(Math.hypot(bx-ax,bz-az)/PASO); for (let c=0;c<=n;c++) marca(mapa,ax+(bx-ax)*c/n,az+(bz-az)*c/n,r); } }
    function haceOcupado() {
      ocupListo=true;
      for (const {p,a} of vias.tramos) traza(losas,p,a/2000+.0028);
      for (const q of INF.p) { let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9; for (const [x,z] of q) { x0=Math.min(x0,x); x1=Math.max(x1,x); z0=Math.min(z0,z); z1=Math.max(z1,z); } for (let u=x0;u<=x1+1.4;u+=2.8) for (let v=z0;v<=z1+1.4;v+=2.8) marca(losas,Math.min(u,x1)/1000,Math.min(v,z1)/1000,.0024); }
      for (const b of INF.ob) { const F=b.k||b.t; if ([38,42,17,47].includes(F)) continue; let R=null, n1=1, n2=1; if (b.w&&b.l) { const ca=Math.cos(b.a||0), sa=Math.sin(b.a||0), e=1.5; n1=Math.ceil((b.w+2*e)/2.8); n2=Math.ceil((b.l+2*e)/2.8); for (let i=0;i<=n1;i++) for (let j=0;j<=n2;j++) { const p=-b.w/2-e+(b.w+2*e)*i/n1, q=-b.l/2-e+(b.l+2*e)*j/n2; marca(losas,(b.c[0]+p*ca-q*sa)/1000,(b.c[1]+p*sa+q*ca)/1000,.0024); } } else if (b.r) { const r=F===44||F===45?2.5:b.r; for (let p=-r;p<=r;p+=2.4) for (let q=-r;q<=r;q+=2.4) if (p*p+q*q<=r*r+3) marca(losas,(b.c[0]+p)/1000,(b.c[1]+q)/1000,.0024); } else if (b.p) { let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9; const P=[]; for (let i=0;i<b.p.length;i+=2) { const x=b.p[i], z=b.p[i+1]; P.push([x,z]); x0=Math.min(x0,x); x1=Math.max(x1,x); z0=Math.min(z0,z); z1=Math.max(z1,z); } for (let u=x0;u<=x1;u+=2.8) for (let v=z0;v<=z1;v+=2.8) { let s=false; for (let i=0,j=P.length-1;i<P.length;j=i++) if ((P[i][1]>v)!==(P[j][1]>v) && u<(P[j][0]-P[i][0])*(v-P[i][1])/(P[j][1]-P[i][1])+P[i][0]) s=!s; if (s) marca(losas,u/1000,v/1000,.0024); } } }
    }
    let rutaCauces=null;
    function haceCauces() { if (rutaCauces===route) return; rutaCauces=route; cauces.clear(); if (!route) return; for (const l of reachesByOrder) for (const r of l) traza(cauces,route.puntos(r).flat(),.0045); }
    const azarI=(x,z,k)=>{ let h=Math.imul(x,374761393)^Math.imul(z,668265263)^Math.imul(k,1274126177); h=Math.imul(h^(h>>>13),1274126177); return ((h^(h>>>16))>>>0)/4294967296; };
    const tronco=new T.Frustum(), pvm=new T.Matrix4(), esfera=new T.Sphere(), camV={p:new T.Vector3(1e9,0,0),q:new T.Quaternion(),ex:0,n:''};
    const umbral=R.umbral, enTierra=(()=>{ const im=shoreline.image, w=im.width, h=im.height, c=document.createElement('canvas'); c.width=w; c.height=h; const q=c.getContext('2d',{willReadFrequently:true}); q.drawImage(im,0,0); const o=new Uint8Array(w*h); for (let y=0;y<h;y+=256) { const n=Math.min(256,h-y), d=q.getImageData(0,y,w,n).data; for (let i=0,k=y*w;i<d.length;i+=4,k++) o[k]=d[i]; } c.width=c.height=1; atlas.costa={o,w,h}; return (x,z)=>o[Math.min(h-1,Math.max(0,Math.floor((z/depth+.5)*h)))*w+Math.min(w-1,Math.max(0,Math.floor((x/width+.5)*w)))]>165; })();
    function especie(x,z,cx,cz) { // [especie, tamaño en m] o nada
      const i=Math.floor((x/width+.5)*matW), j=Math.floor((z/depth+.5)*matH); if (i<0||j<0||i>=matW||j>=matH) return null;
      const m=codigo[j*matW+i], a=azarI(cx,cz,1), b=azarI(cx,cz,2); if (!m || m===9 || m===6) return null;
      const u=Math.floor((x-claro.x0)*claro.kx), v=Math.floor((z-claro.z0)*claro.kz), L=u>=0&&v>=0&&u<claro.w&&v<claro.h ? claro.o[v*claro.w+u] : umbral, h=ground(x,z)*1000;
      if (m===1) return a<.93 && L<umbral*1.42 ? [0,(h>170?8.2:5.6)+b*4.6] : null;
      if (m===8) { const c=(u,v)=>{ const n=codigo[Math.min(matH-1,Math.max(0,j+v))*matW+Math.min(matW-1,Math.max(0,i+u))]; return n===8||n===1||n===2; }; return a<.95 && c(1,0)+c(-1,0)+c(0,1)+c(0,-1)>1 ? [3,3.8+b*3.4] : null; }
      if (h<.12 || !enTierra(x,z)) return null;
      if (m===2) { if (a>.66) return null; return h<170 && b>.86 ? [2,3.4+a*4] : b>.74 ? [0,3.6+a*3] : [1,1.7+b*2.6]; }
      if (m===3 || m===4) return L<umbral*.93 ? (a<.85?[0,6+b*4]:null) : a<(m===3?.028:.02) ? [0,5+b*4.5] : a>.965 ? [1,1.2+b*1.4] : null;
      if (m===5) return a<.05 ? (h<250&&b>.6?[2,2.6+b*2.4]:[1,1.1+b*1.2]) : null;
      return a<.10 ? (b>.7&&h<40?[3,5+b*3]:[0,3.6+b*3.2]) : a>.94 ? [1,1.3+b] : null;
    }
    const troncoDe=new Map(); let troncoK='', troncoL=[]; function troncos(x,z) { if (!opciones.vegetacion) return []; const I=Math.floor(x/CELDA), J=Math.floor(z/CELDA), q=I+','+J+nivel; if (q===troncoK) return troncoL; troncoK=q; troncoL=[]; if (!ocupListo) haceOcupado(); const d=NIVEL[nivel].arboles; for (let j=J-1;j<=J+1;j++) for (let i=I-1;i<=I+1;i++) { if (d<1 && azarI(i,j,5)>Math.min(1,d*1.5)) continue; const k=i+','+j; let s=troncoDe.get(k); if (s===undefined) { s=null; const X=(i+.15+.7*azarI(i,j,3))*CELDA, Z=(j+.15+.7*azarI(i,j,4))*CELDA, e=especie(X,Z,i,j); if (e && e[0]!==1 && libre(X,Z)) { const S=e[1], r=e[0]===2 ? .16 : Math.max(.12,Math.min(.34,(e[0]?.023:.030)*S*(.8+.5*azarI(i,j,7)))), c=[X*1000,Z*1000]; s={y:Math.max(0,ground(X,Z)),h0:-1,h1:e[0]===2?S*.8:S*.5,c,r,fino:1,b:[c[0]-r,c[1]-r,c[0]+r,c[1]+r]}; } troncoDe.set(k,s); } if (s) troncoL.push(s); } return troncoL; }
    let tPlanta=0;
    function planta() {
      const d=camera.position.distanceTo(controls.target), hay=opciones.vegetacion && d<8.5;
      if (!hay) { for (const b of bosques) b.m.visible=false; tunas.m.visible=false; camV.p.set(1e9,0,0); return false; }
      const firma=nivel+(route?.basin?.code||route?.nombre||''); if (camV.p.distanceTo(camera.position)<(V.on?Math.max(d*.02,.006):d*.012) && Math.abs(camV.q.dot(camera.quaternion))>(V.on?.9978:.99994) && camV.ex===exaggeration && camV.n===firma) return false;
      const ahora=performance.now(); if (camV.p.x<1e8 && ahora-tPlanta<(V.on?130:70)) return false; tPlanta=ahora;
      if (!ocupListo) haceOcupado(); haceCauces();
      camV.p.copy(camera.position); camV.q.copy(camera.quaternion); camV.ex=exaggeration; camV.n=firma;
      pvm.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse); tronco.setFromMatrix(pvm);
      const C=camera.position, dens=NIVEL[nivel].arboles, fR=dens<.5?.7:dens<.9?.86:1;
      tunas.n=0; LOD.forEach((L,q0)=>{ const q=L.q; if ((L.madera||L.medio) && !V.on) { bosques[q0].g.maxInstancedCount=bosques[q0].n=0; bosques[q0].m.visible=false; return; }
        const B=bosques[q0], I=B.I.array, J=B.J.array, paso=CELDA*L.k, bl=16, lado=paso*bl, R2=L.max>.2?L.max*fR:L.max, R1=!V.on&&L.min<.2?0:L.min>.2?L.min*fR:L.min, n0=Math.floor((C.x-R2)/lado), n1b=Math.floor((C.x+R2)/lado), m0=Math.floor((C.z-R2)/lado), m1=Math.floor((C.z+R2)/lado), min2=R1**2, max2=R2*R2; let n=0;
        for (let bz=m0;bz<=m1&&n<L.cap;bz++) for (let bx=n0;bx<=n1b&&n<L.cap;bx++) {
          const cx=(bx+.5)*lado, cz=(bz+.5)*lado; if (Math.abs(cx)>width/2 || Math.abs(cz)>depth/2) continue;
          const y=ground(cx,cz)*exaggeration; const dd=(cx-C.x)**2+(y-C.y)**2+(cz-C.z)**2; esfera.center.set(cx,y,cz); esfera.radius=lado*.75+.07+Math.sqrt(dd)*(V.on?.20:.10); if (dd>(R2+lado)**2 || (R1>lado && dd<(R1-lado)**2) || !tronco.intersectsSphere(esfera)) continue;
          for (let j=0;j<bl;j++) for (let i=0;i<bl;i++) {
            // celda elegida dentro del bloque anidado 1, 2×2 o 4×4
            let gx=bx*bl+i, gz=bz*bl+j; if (q===2) { const h=azarI(gx,gz,9)*4|0; gx=gx*2+(h&1); gz=gz*2+(h>>1); } if (q>=1) { const h=azarI(gx,gz,8)*4|0; gx=gx*2+(h&1); gz=gz*2+(h>>1); }
            if (dens<1 && azarI(gx,gz,5)>(V.on?Math.min(1,dens*(L.max<.6?1.5:1)):dens)) continue;
            const x=(gx+.15+.7*azarI(gx,gz,3))*CELDA, z=(gz+.15+.7*azarI(gx,gz,4))*CELDA, dx=x-C.x, dz=z-C.z, y2=ground(x,z), dy=y2*exaggeration-C.y, D=dx*dx+dy*dy+dz*dz; if (D<min2||D>=max2) continue;
            const e=especie(x,z,gx,gz); if (!e || !libre(x,z)) continue;
            if (L.madera && e[0]===2 && tunas.n<tunas.cap) { const k=tunas.n++*4, a=tunas.I.array, b=tunas.J.array; a[k]=x; a[k+1]=y2; a[k+2]=z; a[k+3]=e[1]; b[k]=2; b[k+1]=azarI(gx,gz,6)*6.283; b[k+2]=azarI(gx,gz,7); b[k+3]=.82+.36*azarI(gx,gz,10); continue; } const k=n*4, orilla=1-Math.max(0,(Math.sqrt(D)-R2*.8)/(R2*.2)); I[k]=x; I[k+1]=y2; I[k+2]=z; I[k+3]=e[1]*(q?1+(L.f-1)*(e[0]===2?.35:1):1)*(q===2?Math.max(.05,orilla):1); J[k]=e[0]; J[k+1]=azarI(gx,gz,6)*6.283; J[k+2]=azarI(gx,gz,7); J[k+3]=.82+.36*azarI(gx,gz,10); if (++n>=L.cap) break;
          }
        }
        B.g.maxInstancedCount=n; B.n=n; B.I.updateRange={offset:0,count:n*4}; B.J.updateRange={offset:0,count:n*4}; B.I.needsUpdate=B.J.needsUpdate=true; B.m.visible=n>0;
      });
      tunas.g.maxInstancedCount=tunas.n; tunas.I.needsUpdate=tunas.J.needsUpdate=true; tunas.m.visible=tunas.n>0; return true;
    }

    // ---- nubes del momento, iluminadas por el sol
    const nubesR=(()=>{ const N=90, g=new T.InstancedBufferGeometry(), b=new T.PlaneBufferGeometry(2,2); g.setIndex(b.index); g.setAttribute('position',b.attributes.position); const I=new T.InstancedBufferAttribute(new Float32Array(N*4),4).setUsage(T.DynamicDrawUsage), J=new T.InstancedBufferAttribute(new Float32Array(N*4),4).setUsage(T.DynamicDrawUsage); g.setAttribute('aI',I); g.setAttribute('aJ',J); g.maxInstancedCount=0; return {m:pone(new T.Mesh(g,material('nube.vert','nube.frag',{},{depthWrite:false,...mezcla})),30),g,I,J}; })();
    function ponNubes() {
      const l=[]; if (clouds.visible && hydroGroup.visible) for (const s of clouds.children) if (s.visible && s.material.opacity>.01) l.push(s);
      l.sort((a,b)=>b.position.distanceToSquared(camera.position)-a.position.distanceToSquared(camera.position));
      l.forEach((s,i)=>{ const p=s.position; nubesR.I.setXYZW(i,p.x,p.y,p.z,Math.min(1,s.material.opacity*.17)*paso(1.4,7,p.distanceTo(camera.position))); nubesR.J.setXYZW(i,s.scale.x*.72,s.scale.y*.80,(s.id%97)/9.7,0); }); nubesR.g.maxInstancedCount=l.length; nubesR.I.needsUpdate=nubesR.J.needsUpdate=true; nubesR.m.visible=l.length>0;
    }

    // ---- agua del modelo: ríos de la cuenca activa, desborde y charcas
    const matRio=material('rio.vert','rio.frag',{},{previo:G.olas+G.dulce,depthWrite:false,...mezcla}), propios=new Map();
    function viste(m) { const p=propios.get(m); if (!p) return; m.material=activo?p.real:p.clasico; m.layers.set(activo?1:m.userData.cauce?0:2); m.renderOrder=activo?p.orden:p.antes; }
    function adoptaRio(m) { propios.set(m,{real:matRio,clasico:m.material,orden:-5,antes:m.renderOrder}); viste(m); }
    let hondoT=null, matAgua=null;
    function adoptaAgua(a) {
      hondoT?.dispose(); hondoT=dato(new Uint8Array(a.ancho*a.alto*4),a.ancho,a.alto,T.RGBAFormat,T.UnsignedByteType,true); if (matAgua) { mats.delete(matAgua); matAgua.dispose(); for (const [m,p] of propios) if (p.real===matAgua) propios.delete(m); }
      matAgua=material('crecida.vert','crecida.frag',{uMapa:n1(a.mapa),uHondo:n1(hondoT)},{previo:G.olas+G.dulce,depthWrite:false,...mezcla}); defs(matAgua); propios.set(a.mesh,{real:matAgua,clasico:a.mesh.material,orden:-4.5,antes:a.mesh.renderOrder}); viste(a.mesh);
    }
    function adoptaMas(m,h) { const q=material('crecida.vert','crecida.frag',{uMapa:n1(m.material.map),uHondo:n1(h),uAguaC:{value:new T.Vector4(0,0,0,0)}},{previo:G.olas+G.dulce,depthWrite:false,...mezcla}); defs(q); propios.set(m,{real:q,clasico:m.material,orden:-4.6,antes:m.renderOrder}); viste(m); }
    function adoptaPano(m,uCel,orden) { const q=material('pano.vert','pano.frag',{uCel},{depthWrite:false,...mezcla}); defs(q); propios.set(m,{real:q,clasico:m.material,orden,antes:m.renderOrder}); viste(m); }
    function hondo(a,charcos) { if (!hondoT || hondoT.image.width!==a.ancho) return; const d=hondoT.image.data; d.fill(0); for (const [k,h] of charcos) { d[k*4]=Math.max(d[k*4],Math.round(255*Math.sqrt(Math.min(1,h/3)))); d[k*4+1]=255; } for (let i=0;i<a.calado.length;i++) if (a.calado[i]>0) { d[i*4]=Math.round(255*Math.sqrt(Math.min(1,a.calado[i]/3))); d[i*4+1]=0; } hondoT.needsUpdate=true; }

    // ---- mapa de sombras de edificios y árboles alrededor de la vista
    const camS=new T.OrthographicCamera(-1,1,1,-1,.1,12); let sombraRT=null, firmaS='';
    function haceSombra(cambio) {
      const N=V.on && V.calle && NIVEL[nivel].sombra ? 2048 : NIVEL[nivel].sombra, d=camera.position.distanceTo(controls.target), hay=N && opciones.sombras && (V.on || d<5) && U.uSol.value.y>.06 && (bosques.some(b=>b.m.visible) || zonasEd.some(z=>z.visible));
      if (!hay) { M.uSombraR.value=0; firmaS=''; return; }
      const r=V.on?V.sombra:Math.min(2.4,Math.max(.12,d*.95)), s=U.uSol.value, c=V.on?V.foco:controls.target, f=[c.x/(r*.04),c.y/(r*.04),c.z/(r*.04)].map(Math.round).join()+r.toFixed(2)+s.x.toFixed(3)+s.z.toFixed(3)+N+exaggeration;
      if (f===firmaS && !cambio) return; firmaS=f;
      if (!sombraRT || sombraRT.width!==N) { sombraRT?.dispose(); sombraRT=destino(N,N,{byte:true,prof:2}); M.uSombra.value=sombraRT.depthTexture; }
      camS.left=camS.bottom=-r; camS.right=camS.top=r; camS.near=.1; camS.far=9; camS.position.copy(c).addScaledVector(s,4.5); camS.up.set(0,1,0); if (s.y>.98) camS.up.set(0,0,1); camS.lookAt(c); camS.updateMatrixWorld(); camS.matrixWorldInverse.getInverse(camS.matrixWorld);
      // se ajusta al píxel para que la sombra no tiemble al mover la vista
      const e=camS.matrixWorldInverse.elements, px=2*r/N; e[12]=Math.round(e[12]/px)*px; e[13]=Math.round(e[13]/px)*px; camS.matrixWorld.getInverse(camS.matrixWorldInverse); camS.updateProjectionMatrix(); const act=camS.updateMatrixWorld; camS.updateMatrixWorld=()=>{}; camS.layers.set(4);
      mArbP.uniforms.uOjo.value.copy(c).addScaledVector(s,60); mArbP2.uniforms.uOjo.value.copy(mArbP.uniforms.uOjo.value); U.uCamA.value.w=0; for (const b of bosques) b.m.material=b.prof; tunas.m.material=tunas.prof; const cercaS=m=>{ const u=m.userData, si=Math.hypot(u.c.x-c.x,u.c.z-c.z)<r*1.5+u.r; if (si) m.layers.enable(4); else m.layers.disable(4); }; for (const z of zonasEd) { z.material=mEdP; cercaS(z); } for (const o of DET.hechas.values()) if (o.m) { o.m.material=mEdP; cercaS(o.m); } for (const m of obrasM) if (!m.userData.tend) cercaS(m); for (const m of obrasM) if (!m.userData.tend) m.material=mObP; const u=M.uSombra.value; M.uSombra.value=null; renderer.setRenderTarget(sombraRT); renderer.autoClear=true; renderer.render(scene,camS); renderer.autoClear=false; M.uSombra.value=u; U.uCamA.value.w=1; for (const b of bosques) b.m.material=b.real; tunas.m.material=tunas.real; for (const z of zonasEd) z.material=mEd; for (const o of DET.hechas.values()) if (o.m) o.m.material=mEd; for (const m of obrasM) if (!m.userData.tend) m.material=mOb; camS.updateMatrixWorld=act;
      M.uSombraM.value.multiplyMatrices(camS.projectionMatrix,camS.matrixWorldInverse); M.uSombraR.value=r;
    }

    // ---- espejo plano: la isla vista desde debajo del nivel del mar
    const camE=new T.PerspectiveCamera(), refl=new T.Matrix4(); let espejoRT=null; camE.updateMatrixWorld=()=>{}; camE.layers.set(3);
    function haceEspejo(w,h) {
      const k=NIVEL[nivel].espejo, y=marM.position.y, D=camera.position.distanceTo(controls.target), s=(camera.position.y-y)/Math.max(.01,D), f=opciones.reflejo&&k ? Math.min(1,Math.max(0,(.80-s)/.22)) : 0; E.uEspejoF.value=f; if (f<=0) return;
      const W=Math.round(w*k), H=Math.round(h*k); if (!espejoRT || espejoRT.width!==W || espejoRT.height!==H) { espejoRT?.dispose(); espejoRT=destino(W,H,{prof:1}); E.uEspejo.value=espejoRT.texture; }
      refl.set(1,0,0,0, 0,-1,0,2*y, 0,0,1,0, 0,0,0,1); camE.projectionMatrix.copy(camera.projectionMatrix); camE.projectionMatrixInverse.copy(camera.projectionMatrixInverse); camE.matrixWorldInverse.multiplyMatrices(camera.matrixWorldInverse,refl); camE.matrixWorld.getInverse(camE.matrixWorldInverse); camE.near=camera.near; camE.far=camera.far;
      M.uCorte.value=y; const r=M.uSombraR.value; M.uSombraR.value=0; renderer.setRenderTarget(espejoRT); const c=renderer.getClearColor().clone(), a=renderer.getClearAlpha(); renderer.setClearColor(0,0); renderer.autoClear=true; const u=E.uEspejo.value, A=U.uCamA.value, B=U.uCamB.value, a0=A.clone(), b0=B.clone(), ye=2*y-camera.position.y; A.y=Math.round(ye*1024)/1024; B.y=ye-A.y; A.w=1; E.uEspejo.value=null; renderer.render(scene,camE); A.copy(a0); B.copy(b0); E.uEspejo.value=u; renderer.autoClear=false; renderer.setClearColor(c,a); M.uCorte.value=-9; M.uSombraR.value=r;
    }

    // ---- sol, cielo, viento, humedad
    const mzc=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t), paso=(a,b,x)=>{ const t=Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t); };
    let horaLocal=8.5, elevSol=.5, fogCSS=null;
    function astros(now) {
      const fila=weatherSeries[weatherIndex]; let t=Date.now()/1000; if (opciones.horaDatos && fila?.stamp>1e9) t=fila.stamp; const loc=new Date((t-21600)*1000), dia=(Date.UTC(loc.getUTCFullYear(),loc.getUTCMonth(),loc.getUTCDate())-Date.UTC(loc.getUTCFullYear(),0,0))/864e5; horaLocal=opciones.horaDatos ? loc.getUTCHours()+loc.getUTCMinutes()/60 : opciones.hora;
      const B=2*Math.PI*(dia-81)/364, eot=9.87*Math.sin(2*B)-7.53*Math.cos(B)-1.5*Math.sin(B), de=.4091*Math.sin(2*Math.PI*(284+dia)/365), la=cfg.geo.lat*Math.PI/180, H=(horaLocal+6+cfg.geo.lon/15+eot/60-12)*Math.PI/12;
      const se=Math.sin(la)*Math.sin(de)+Math.cos(la)*Math.cos(de)*Math.cos(H), el=Math.asin(se), az=Math.atan2(Math.sin(H),Math.cos(H)*Math.sin(la)-Math.tan(de)*Math.cos(la))+Math.PI; elevSol=el*180/Math.PI;
      const noche=1-paso(-7,1.5,elevSol), alto=Math.max(elevSol,noche>.5?-90:1.2)*Math.PI/180; U.uNoche.value=noche;
      if (noche>.5) U.uSol.value.set(.52,.62,.59).normalize(); else U.uSol.value.set(Math.sin(az)*Math.cos(alto),Math.sin(alto),-Math.cos(az)*Math.cos(alto)).normalize();
      const m=1/(Math.max(.02,Math.sin(Math.max(elevSol,0)*Math.PI/180))+.15*Math.pow(Math.max(elevSol,0)+3.885,-1.253)), nub=U.uNube.value, dir=noche>.5 ? [.115,.145,.215].map(v=>v*paso(.5,1,noche)) : [.055,.115,.245].map(b=>3.55*Math.exp(-b*Math.min(m,26))*paso(-1.5,5,elevSol)); const vel=1-.20*Math.pow(nub,2.2); const tor=V.on ? V.lluvia : 0; U.uSolC.value.set(...dir.map(v=>v*vel*(1-.72*tor)));
      const f=paso(0,26,elevSol), g=paso(-9,3,elevSol); let cen=mzc(mzc([.0045,.0075,.018],[.055,.085,.20],g),[.105,.235,.52],f), hor=mzc(mzc([.010,.015,.030],[.62,.36,.22],g),[.43,.575,.79],f), bri=mzc(mzc([.012,.016,.024],[1.5,.62,.20],g),[.72,.62,.46],f);
      const gris=[.60,.635,.67].map(v=>v*(.06+.94*Math.max(g*.35,f))), q=Math.pow(nub,1.6)*(V.on?.74:.42); cen=mzc(cen,gris.map(v=>v*.82),q); hor=mzc(hor,gris,q); bri=bri.map(v=>v*(1-q*.8)); if (tor) { cen=cen.map(v=>v*(1-.34*tor)); hor=hor.map(v=>v*(1-.30*tor)); } U.uCenit.value.set(...cen); U.uHoriz.value.set(...hor); U.uBrillo.value.set(...bri); U.uRebote.value.set(hor[0]*.20+dir[0]*.045,hor[1]*.20+dir[1]*.045,hor[2]*.15+dir[2]*.03);
    }
    // El camino que recorre el viento se suma cuadro a cuadro. Antes era viento × reloj: al cambiar el viento (otra hora, otra cuenca),
    // olas, nubes y bruma saltaban cientos de metros de golpe.
    let relojV=0; const olaD=[0,0], frac=v=>v-Math.floor(v);
    // trenes de olas: de 96 m a 2 m de largo, con rumbo dominante del sureste (alisios) y más abiertos cuanto más cortos
    const TRENES=Array.from({length:14},(_,i)=>{ const L=[96,71,54.6,39.2,31.4,22.1,17.3,12.7,9.1,6.9,5.2,3.7,2.8,2.05][i], k=2*Math.PI/L, abre=[.08,-.52,.64,-.20,1.02,-.86,.38,1.30,-1.22,.14,-1.62,.84,-.52,1.72][i], r=-2.30+abre; return {x:Math.cos(r)*k,z:Math.sin(r)*k,w:Math.sqrt(9.81*k*Math.tanh(k*40)),f:i*2.39996,p:[.013,.018,.022,.027,.031,.036,.040,.043,.046,.048,.048,.047,.044,.040][i]}; });
    const TEXTURAS=[[1,0,0,1,530,-1.2],[.3,.95,-.95,.3,43,1.9],[-.6,.8,-.8,-.6,12,-1.3],[.8,-.6,.6,.8,3.7,-.8],[.8,.6,-.6,.8,97,0],[.5,-.87,.87,.5,31,0]];
    function correViento(now) {
      const dt=reducedMotion.matches ? 0 : Math.min(.25,Math.max(0,(now-relojV)/1000)), v=U.uViento.value, d=U.uDeriva.value, n=Math.hypot(v.x+.001,v.y+.001)||1; relojV=now;
      d.x+=v.x*dt; d.y+=v.y*dt; olaD[0]+=(v.x+.001)/n*dt; olaD[1]+=(v.y+.001)/n*dt;
    }
    function faseOlas() {
      const o=U.uOri.value, X=o.x*1000, Z=o.y*1000, t=U.uT.value; E.uCamM.value.set((camera.position.x-o.x)*1000,(camera.position.z-o.y)*1000);
      TEXTURAS.forEach(([a,b,c,d,s,k],i)=>{ const ex=i===4?t*1.1:i===5?-t*.6:olaD[0]*k, ez=i===4?-t*.8:i===5?-t*.9:olaD[1]*k; E.uOl.value[i].set(frac((X*a+Z*b+ex)/s),frac((X*c+Z*d+ez)/s)); });
      TRENES.forEach((o,i)=>E.uOnda.value[i].set(o.x,o.z,(o.x*X+o.z*Z-o.w*t+o.f)%(2*Math.PI),o.p));
    }
    let primera=true;
    function tiempo(now) {
      const reposo=reducedMotion.matches; U.uT.value=reposo ? 0 : (now/1000)%36000; U.uEx.value=exaggeration;
      const L=localMeteo, media=a=>a&&a.length ? a.reduce((s,v)=>s+v,0)/a.length : 0, est=media(L?.east), sur=media(L?.south); let vx=Number.isFinite(est)?est:0, vz=Number.isFinite(sur)?sur:0; if (Math.hypot(vx,vz)<.6) { vx=-1.6; vz=-3.2; } const k=primera?1:.04, V=U.uViento.value; V.x+=(vx-V.x)*k; V.y+=(vz-V.y)*k; correViento(now);
      const nub=L?.cloud ? media(L.cloud)/100 : .35; U.uNube.value+=((Number.isFinite(nub)?nub:.35)-U.uNube.value)*k;
      let s=0; for (let i=0;i<14;i++) { const f=weatherSeries[weatherIndex-i]; if (!f || f.count>30) break; const h=Math.max(1,f.count||1); s+=(f.total||0)*Math.exp(-i*h/6); } if (L?.rain) s=Math.max(s,media(L.rain)*1.2); const moja=1-Math.exp(-s/2.6); U.uMojado.value+=(moja-U.uMojado.value)*(primera?1:.06); primera=!localMeteo; if (!Number.isFinite(U.uMojado.value)) U.uMojado.value=0;
    }

    // ---- posproceso
    const P={}; let W=0,H=0,msaa=null,hdr=null;
    const mSS=post('ssao.frag',{tD:n1(null),uPi:{value:camera.projectionMatrixInverse},uPix:v2(),uRadio:n1(.010),uFoc:n1(1),uLejos:n1(6)},{defines:{MUESTRAS:9}}), mSu=post('suaviza.frag',{uA:n1(null),uPix:v2()}), mSN=post('suavizaN.frag',{uA:n1(null),tD:n1(null),uPix:v2(),uNF:v2(.01,500)}), mNi=post('niebla.frag',{uCam:{value:camera.position},tD:n1(null),uPVi:{value:new T.Matrix4()},uAire:n1(.004),uGarua:n1(0),uLejosN:n1(420),uTecNie:n1(1),uCinta:v2(Math.max(.16,Math.min(.45,cima*.40)),Math.max(.34,Math.min(1.05,cima*.90)))},{defines:{PASOS:12}});
    const mBa=post('baja.frag',{uA:n1(null),uPix:v2(),uUmbral:n1(0)},{comun:false}), mSb=post('sube.frag',{uA:n1(null),uB:n1(null),uPix:v2(),uMez:n1(.8)},{comun:false});
    const mFi=post('final.frag',{uCam:{value:camera.position},tH:n1(null),tD:n1(null),tN:n1(null),tB:n1(null),tO:n1(null),uCapas:n1(texture),uPVi:{value:new T.Matrix4()},uPix:v2(),uPixN:v2(),uExpo:n1(1),uBloom:n1(1),uTecACES:n1(1),uTecSS:n1(0),uCapasF:n1(1),uCapasN:n1(surface.width),uFXAA:n1(1),uTecNie:n1(1)},{depthTest:true,depthWrite:true,depthFunc:T.AlwaysDepth}); mFi.extensions.fragDepth=true;
    texture.premultiplyAlpha=true;
    const pon=(m,k,v)=>{ if (m.defines[k]!==v) { m.defines[k]=v; m.needsUpdate=true; } };
    function lienzos() {
      const N=NIVEL[nivel], w=Math.max(2,Math.round(renderer.domElement.width*N.escala*(P.rebaja||1))), h=Math.max(2,Math.round(renderer.domElement.height*N.escala*(P.rebaja||1))); if (w===W && h===H && P.nivel===nivel) return;
      W=w; H=h; P.nivel=nivel; for (const k of ['ss','ss2','ni','ni2']) { P[k]?.dispose(); P[k]=null; } P.br?.forEach(r=>r.dispose()); P.br=[]; P.sb?.forEach(r=>r.dispose()); P.sb=[]; hdr?.dispose(); hdr=destino(w,h,{prof:2});
      if (msaa) { gl.deleteFramebuffer(msaa.f); gl.deleteRenderbuffer(msaa.c); gl.deleteRenderbuffer(msaa.d); msaa=null; }
      if (N.msaa) { const m=Math.min(N.msaa,Math.max(...(gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES)||[0]),0)); if (m>1) { const f=gl.createFramebuffer(), c=gl.createRenderbuffer(), d=gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER,c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER,m,gl.RGBA16F,w,h); gl.bindRenderbuffer(gl.RENDERBUFFER,d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER,m,gl.DEPTH_COMPONENT32F,w,h); gl.bindFramebuffer(gl.FRAMEBUFFER,f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,d); if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE) msaa={f,c,d}; renderer.state.reset(); renderer.setRenderTarget(null); gl.bindFramebuffer(gl.FRAMEBUFFER,null); } }
      if (N.ssao) { P.ss=destino(w/2,h/2,{byte:true}); P.ss2=destino(w/2,h/2,{byte:true}); } pon(mSS,'MUESTRAS',N.ssao||7);
      P.ni=destino(w/2,h/2); P.ni2=destino(w/2,h/2); pon(mNi,'PASOS',N.niebla); let bw=w/2,bh=h/2; for (let i=0;i<5 && bw>6 && bh>6;i++) { P.br.push(destino(bw,bh)); if (i<4) P.sb.push(destino(bw,bh)); bw/=2; bh/=2; }
    }
    // objetos según la técnica y la calidad
    function defs(m) { const N=NIVEL[nivel]; let c=false; for (const [k,v] of [['SOMBRA_OBJ',N.sombra>0],['DOBLE',N.doble>0]]) if (Boolean(m.defines[k])!==v && (m.fragmentShader.includes(k) || m.vertexShader.includes(k))) { if (v) m.defines[k]=1; else delete m.defines[k]; c=true; } if (c) m.needsUpdate=true; }
    function ajusta() {
      const N=NIVEL[nivel], o=opciones; if (listo) { haceTejas(o.prueba||N.teja); hacePesosSi(N.teja>512?1:.5); } for (const m of mats) if (m!==mLuz && m!==mAO) defs(m); firmaLuz=firmaAO=''; firmaS=''; camV.p.set(1e9,0,0);
      U.uTecRui.value=+o.ruido; U.uTecNor.value=+o.normales; U.uTecRug.value=+o.rugosidad; U.uTecAO.value=+o.oclusion; U.uTecSom.value=+o.sombras; U.uTecSSS.value=+o.sss; U.uTecRef.value=+o.reflejo; U.uTecCau.value=+o.causticas; U.uTecRim.value=+o.borde; M.uDatos.value=o.agua;
      for (const m of vias.mallas) m.visible=o.vias==='real'; renderer.setPixelRatio(Math.min(devicePixelRatio,activo?N.pr:1.7)); if (innerWidth && innerHeight) renderer.setSize(innerWidth,innerHeight); terrain.layers.set(2); sea.layers.set(2); dirty=true;
    }
    let pesosF=0; function hacePesosSi(f) { if (pesosF!==f) { pesosF=f; hacePesos(f); } }

    // ================= a baja altura: hierba, piedras, postes, agua a su nivel, lluvia y aves alrededor de la cámara
    const V={on:false,calle:false,agl:9,datos:true,sombra:.12,foco:new T.Vector3(),dron:null,mascara:null,lluvia:0,vel:[0,0,0],senales:[],prueba:null}, L01=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));
    const C0={uMasc:n1(null),uMascC:v3(0,0,1),uMata:v3(.00036,100,.018)}, sacar=s=>{ let k=s; return ()=>(k=(k*16807)%2147483647)/2147483647; };
    const mata=(()=>{ const g=new T.InstancedBufferGeometry(), p=[], b=[], ind=[], r=sacar(31); for (let i=0;i<12;i++) { const a=i*2.39996+r()*.8, z=r(), v=b.length/4; for (const [x,y] of [[-1,0],[1,0],[-1,.5],[1,.5],[0,1]]) { p.push(0,0,0); b.push(x,y,a,z); } ind.push(v,v+1,v+2,v+2,v+1,v+3,v+2,v+3,v+4); }
      g.setAttribute('position',new T.Float32BufferAttribute(p,3)); g.setAttribute('aB',new T.Float32BufferAttribute(b,4)); g.setIndex(ind); g.maxInstancedCount=1; const m=pone(new T.Mesh(g,tarde(material('pasto.vert','pasto.frag',C0))),-1.5); m.visible=false; return m; })();
    const hierbaT=(()=>{ const c=document.createElement('canvas'); c.width=512; c.height=256; const x=c.getContext('2d'), r=sacar(97); for (let i=0;i<210;i++) { const px=14+r()*484, h=(.35+.65*Math.pow(r(),.7))*236*(1-Math.pow(Math.abs(px/256-1),3)*.45), ln=(r()-.5)*h*.75, w=2.6+r()*4.2, g=Math.round(70+150*r()), base=258; x.beginPath(); x.moveTo(px-w,base); x.quadraticCurveTo(px-w*.4+ln*.25,base-h*.6,px+ln,base-h); x.quadraticCurveTo(px+w*.7+ln*.25,base-h*.55,px+w,base); x.closePath(); const q=x.createLinearGradient(0,base,0,base-h); q.addColorStop(0,'rgb(128,'+Math.round(g*.62)+',128)'); q.addColorStop(1,'rgb(128,'+g+',128)'); x.fillStyle=q; x.fill(); } const t=new T.CanvasTexture(c); t.anisotropy=4; return t; })();
    const mataL=(()=>{ const g=new T.InstancedBufferGeometry(), p=[], b=[], ind=[]; for (let i=0;i<3;i++) { const v=b.length/4; for (const [x,y] of [[-1,0],[1,0],[-1,1],[1,1]]) { p.push(0,0,0); b.push(x,y,i*1.0472,i/3); } ind.push(v,v+1,v+2,v+2,v+1,v+3); } g.setAttribute('position',new T.Float32BufferAttribute(p,3)); g.setAttribute('aB',new T.Float32BufferAttribute(b,4)); g.setIndex(ind); g.maxInstancedCount=1; const m=pone(new T.Mesh(g,tarde(material('pasto.vert','pasto.frag',{...C0,uMata:v3(.00072,120,.043),uHierba:n1(hierbaT)},{defines:{CARTA:1}}))),-1.55); m.visible=false; return m; })();
    const piedras=(()=>{ const b=new T.IcosahedronBufferGeometry(1,1), g=new T.InstancedBufferGeometry(); g.setAttribute('position',b.attributes.position); g.setAttribute('aB',b.attributes.position.clone()); g.maxInstancedCount=1; const m=pone(new T.Mesh(g,tarde(material('pasto.vert','pasto.frag',{...C0,uMata:v3(.0011,40,.022)},{defines:{PIEDRA:1}}))),-1.6); m.visible=false; return m; })();
    // zonas sin hierba: calzadas y edificios, dibujados en un lienzo pequeño que se mueve con la cámara
    const lienzoM=document.createElement('canvas'); lienzoM.width=lienzoM.height=512; const ctxM=lienzoM.getContext('2d'), texM=new T.CanvasTexture(lienzoM); texM.flipY=false; texM.generateMipmaps=false; texM.minFilter=T.LinearFilter; C0.uMasc.value=texM; const MAS=.112, centroM=[1e9,0];
    function haceMascara() { const c=camera.position; if (Math.hypot(c.x-centroM[0],c.z-centroM[1])<.013) return; centroM[0]=c.x; centroM[1]=c.z; const x0=c.x-MAS/2, z0=c.z-MAS/2; ctxM.setTransform(1,0,0,1,0,0); ctxM.fillStyle='#000'; ctxM.fillRect(0,0,512,512); ctxM.setTransform(512/(MAS*1000),0,0,512/(MAS*1000),-x0*512/MAS,-z0*512/MAS); V.mascara?.(ctxM,c.x,c.z,MAS*.75); texM.needsUpdate=true; C0.uMascC.value.set(x0,z0,1/MAS); }

    // piezas con color por vértice: se juntan varias figuras en una sola malla (medidas en metros)
    const caja=(w,h,d,x=0,y=0,z=0,rx=0,ry=0,rz=0)=>{ const g=new T.BoxBufferGeometry(w,h,d); g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x,y,z); return g; }, cil=(a,b,h,n,x=0,y=0,z=0,rx=0,rz=0)=>{ const g=new T.CylinderBufferGeometry(a,b,h,n); g.rotateX(rx); g.rotateZ(rz); g.translate(x,y,z); return g; }, bola=(sx,sy,sz,x=0,y=0,z=0,n=14)=>{ const g=new T.SphereBufferGeometry(1,n,Math.ceil(n*.6)); g.scale(sx,sy,sz); g.computeVertexNormals(); g.translate(x,y,z); return g; };
    function junta(lista,G2=T.BufferGeometry) { const P=[],N=[],Q=[],C=[],I=[]; for (const [g,c,rug=.7] of lista) { const b=P.length/3, p=g.attributes.position, n=g.attributes.normal, u=g.attributes.uv; for (let i=0;i<p.count;i++) { P.push(p.getX(i),p.getY(i),p.getZ(i)); N.push(n.getX(i),n.getY(i),n.getZ(i)); Q.push(u.getX(i),u.getY(i)); C.push(...c,rug); } const ix=g.index ? g.index.array : Array.from({length:p.count},(_,i)=>i); for (const i of ix) I.push(b+i); } const g=new G2(); g.setAttribute('position',new T.Float32BufferAttribute(P,3)); g.setAttribute('normal',new T.Float32BufferAttribute(N,3)); g.setAttribute('uv',new T.Float32BufferAttribute(Q,2)); g.setAttribute('aCo',new T.Float32BufferAttribute(C,4)); g.setIndex(I); return g; }
    const postes=(()=>{ const H=[.30,.29,.27], M2=[.20,.21,.22]; const g=junta([[cil(.085,.15,8.2,9,0,4.1,0),H,.9],[cil(.032,.036,1.62,6,.78,7.0,0,0,-Math.PI/2+.10),M2,-.45],[caja(.56,.07,.22,1.62,7.04,0),M2,-.5],[caja(.42,.02,.16,1.62,6.998,0),[5.2,4.3,2.9],.5],[caja(.36,.05,.36,0,7.75,0),H,.9],[cil(.05,.05,.16,6,.12,7.9,.0),[.12,.075,.05],.5]],T.InstancedBufferGeometry); const n=vias.postes.length/4; g.setAttribute('aI',new T.InstancedBufferAttribute(n?vias.postes:new Float32Array(4),4)); g.maxInstancedCount=n; const m=pone(new T.Mesh(g,tarde(material('pieza.vert','pieza.frag',{},{defines:{MUCHAS:1}}))),-1.4); m.visible=false; return m; })();

    // ---- el dron: se ve en la vista en tercera persona
    const dron=(()=>{ const o=new T.Group(), gris=[.20,.21,.22], osc=[.028,.031,.035], oro=[.62,.40,.10], teal=[.045,.30,.26]; const l=[[bola(.064,.030,.112,0,0,0,18),gris,.40],[bola(.046,.018,.086,0,.018,-.004,16),osc,.26],[caja(.010,.004,.120,-.030,.0315,0,0,0,.35),teal,.4],[caja(.010,.004,.120,.030,.0315,0,0,0,-.35),teal,.4],[caja(.034,.018,.052,0,.006,.108),osc,.5],[bola(.022,.022,.022,0,-.026,-.104,12),osc,.18],[bola(.012,.012,.006,0,-.026,-.125,10),[.02,.03,.05],.08],[caja(.050,.012,.030,0,-.008,-.100),osc,.5]];
      const mot=[]; for (const sx of [-1,1]) for (const sz of [-1,1]) { const x=.150*sx, z=.128*sz, a=Math.atan2(z-.05*sz,x-.045*sx), L=Math.hypot(x-.045*sx,z-.05*sz); const b=caja(L,.016,.024,L/2,0,0); b.rotateY(-a); b.translate(.045*sx,.008,.05*sz); l.push([b,osc,.5],[cil(.0135,.0145,.030,12,x,.020,z),[.05,.054,.06],.45],[cil(.0148,.0148,.004,12,x,.034,z),oro,.4],[cil(.004,.003,.050,6,x,-.022,z),osc,.6],[bola(.0065,.0065,.0065,x,-.006,z,8),sz<0?[9,1.1,.5]:[.8,8,1.6],.4]); mot.push([x,.043,z]); }
      const c=pone(new T.Mesh(junta(l),tarde(material('pieza.vert','pieza.frag',{}))),6); mundo.remove(c); o.add(c); const mh=tarde(material('helice.vert','helice.frag',{uGiro:n1(0)},{depthWrite:false,...mezcla})); for (const [x,y,z] of mot) { const g=new T.PlaneBufferGeometry(.21,.21); g.rotateX(-Math.PI/2); const h=pone(new T.Mesh(g,mh),7); mundo.remove(h); h.position.set(x,y,z); o.add(h); } o.visible=false; mundo.add(o); return {o,mh}; })();

    // ---- quien recorre la isla: mismos modelos, con la luz del entorno y un mapa de sombra solo para la figura
    const figR={}, figFreno=n1(0), camY=new T.OrthographicCamera(-1,1,1,-1,.001,.06), mYo={}; let yoRT=null; camY.layers.set(6);
    for (const [k,n] of Object.entries(FIGURAS.NH)) { figR[k]=tarde(material('figura.vert','figura.frag',{uHue:FIGURAS.HU[k],uFreno:figFreno,uTela:n1(k==='persona'?1:.25)},{defines:{HUESOS:n}})); mYo[k]=new T.ShaderMaterial({uniforms:{uHue:FIGURAS.HU[k]},defines:{HUESOS:n},vertexShader:G['figura.vert'],fragmentShader:'void main(){ gl_FragColor=vec4(1.); }',side:T.DoubleSide}); }
    function visteFigura() { for (const [k,m] of Object.entries(FIGURAS.M)) { const real=activo; if (m.userData.real===real) continue; m.userData.real=real; m.userData.plano=m.userData.plano||m.material; if (real) defs(figR[k]); m.material=real?figR[k]:m.userData.plano; m.layers.set(real?1:5); if (real) m.layers.enable(6); } }
    function sombraFigura() {
      const f=V.figura, C=U.uYoC.value; if (!f || !opciones.sombras) { C.w=0; U.uYoV.value.w=0; return; } const [an,la,r]=FIGURAS.TAM[f.paso], s=U.uSol.value; U.uYoV.value.set(f.x,f.y+(f.paso==='auto'?.0010:.0009),f.z,f.tercera ? f.paso==='auto'?.0021:.00105 : 0); U.uYoA.value.set(f.rum*Math.PI/180,an,la,.0035); figFreno.value+=((f.freno?1:0)-figFreno.value)*.3; if (s.y<.03) { C.w=0; return; }
      if (!yoRT) yoRT=destino(1024,1024,{byte:true,prof:2}); const cy=f.y+(f.paso==='auto'?.00085:.00090); C.set(f.x,cy,f.z,r); camY.left=camY.bottom=-r; camY.right=camY.top=r; camY.near=.0005; camY.far=.0205; camY.position.set(f.x+s.x*.010,cy+s.y*.010,f.z+s.z*.010); camY.up.set(0,s.y>.98?0:1,s.y>.98?1:0); camY.lookAt(f.x,cy,f.z); camY.updateMatrixWorld(); camY.updateProjectionMatrix();
      const M0=FIGURAS.M, an0=U.uYo.value; U.uYo.value=null; const vis={}; for (const k in M0) { vis[k]=M0[k].visible; M0[k].visible=k==='persona' ? f.paso!=='auto' : f.paso===k; M0[k].material=mYo[k]; } renderer.setRenderTarget(yoRT); const a=renderer.autoClear; renderer.autoClear=true; renderer.render(scene,camY); renderer.autoClear=a; for (const k in M0) { M0[k].visible=vis[k]; M0[k].material=figR[k]; } U.uYo.value=yoRT.depthTexture;
      U.uYoM.value.multiplyMatrices(camY.projectionMatrix,camY.matrixWorldInverse).multiply(new T.Matrix4().makeTranslation(f.x,cy,f.z));
    }

    // ---- agua del modelo a la altura real que alcanza
    const cercaA=(()=>{ const m=pone(new T.Mesh(new T.PlaneBufferGeometry(2,2,110,110),null),.95); m.visible=false; return m; })(), cajaA={value:new T.Vector4()}; let aguaDe=null;
    // ---- lluvia y aves
    const gotas=(()=>{ const g=new T.InstancedBufferGeometry(), N=3400, r=sacar(77), G2=new Float32Array(N*4); for (let i=0;i<N*4;i++) G2[i]=r(); g.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(12),3)); g.setAttribute('aQ',new T.Float32BufferAttribute([-1,-.5,1,-.5,-1,.5,1,.5],2)); g.setIndex([0,1,2,2,1,3]); g.setAttribute('aG',new T.InstancedBufferAttribute(G2,4)); g.maxInstancedCount=N; const m=pone(new T.Mesh(g,tarde(material('lluvia.vert','lluvia.frag',{uLluvia:n1(0),uVelC:v3(),uDesp:v3()},{depthWrite:false,...mezcla}))),35); m.visible=false; return m; })();
    const aves=(()=>{ const g=new T.InstancedBufferGeometry(), N=9, r=sacar(5), I=new Float32Array(N*4); for (let i=0;i<N;i++) I.set([.045+.10*r(),.040+.075*r(),r()*6.28,(.05+.05*r())*(r()<.3?-1:1)],i*4); const A=[0,.13, .5,.10, 1,-.10, .5,-.07, 0,-.15], F=[]; for (const s of [1,-1]) { const v=i=>[A[i*2]*s,0,A[i*2+1]]; for (const t of [[0,1,3],[0,3,4],[1,2,3]]) for (const i of t) F.push(...v(i)); } F.push(0,0,-.12,.07,0,-.52,0,0,-.36, 0,0,-.12,0,0,-.36,-.07,0,-.52, .035,0,.05,-.035,0,.05,0,0,.30); g.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(F.length),3)); g.setAttribute('aF',new T.Float32BufferAttribute(F,3)); g.setAttribute('aI',new T.InstancedBufferAttribute(I,4)); g.maxInstancedCount=N; const m=pone(new T.Mesh(g,tarde(material('ave.vert','ave.frag',{uCen:v3(1e6,0,0)}))),5); m.visible=false; return m; })();

    // ---- señal de cada cruce del SAT: poste, regla de 2 m y panel con el estado del momento
    const geoS=(()=>{ const u=(g,x0,y0,x1,y1)=>{ const q=g.attributes.uv; for (let i=0;i<q.count;i++) q.setXY(i,x0+(x1-x0)*q.getX(i),y0+(y1-y0)*q.getY(i)); return g; }, W2=[1,1,1], cara=(w,h,x,y,z,ry)=>{ const g=new T.PlaneBufferGeometry(w,h); g.rotateY(ry); g.translate(x,y,z); return g; }; const l=[[u(cil(.035,.035,3.05,8,0,1.52,0),.97,.01,.99,.02),W2,.5]]; for (const [z,r] of [[.045,0],[-.045,Math.PI]]) l.push([u(cara(.90,.96,0,2.56,z,r),0,.25,.8,1),W2,.6],[u(cara(.17,2.0,0,1.0,z,r),.82,0,.94,1),W2,.6]); return junta(l); })(), senalesM=[];
    function poneSenales() {
      const l=V.on ? V.senales : [];
      while (senalesM.length<l.length) { const c=document.createElement('canvas'); c.width=320; c.height=512; const t=new T.CanvasTexture(c); t.anisotropy=4; const m=pone(new T.Mesh(geoS,tarde(material('pieza.vert','pieza.frag',{uDib:n1(t)},{defines:{DIBUJO:1}}))),-1.3); defs(m.material); senalesM.push({m,c,t,f:''}); }
      senalesM.forEach((s,i)=>{ const d=l[i]; s.m.visible=Boolean(d); if (!d) return; s.m.position.set(d.x,d.y,d.z); s.m.rotation.set(0,d.g,0); s.m.scale.setScalar(.001); const f=d.id+d.estado+d.dato; if (f===s.f) return; s.f=f; d.pinta(s.c); s.t.needsUpdate=true; });
    }
    let tFar=-1e9; const desp=(v,m)=>((v%m)+m)%m;
    function ponCerca(now) {
      const N=NIVEL[nivel], c=camera.position, h=V.agl, on=V.on; U.uJ.value=on ? L01(h/.15,.01) : 1; const ce=on ? 1-paso(.05,.17,h) : 0; U.uCerca.value=ce; const o=U.uOri.value; if (!on) o.set(0,0); else if (Math.max(Math.abs(c.x-o.x),Math.abs(c.z-o.y))>.7) o.set(Math.round(c.x*4)/4,Math.round(c.z*4)/4);
      const hi=q=>Math.round(q*1024)/1024, A=U.uCamA.value; A.set(hi(c.x),hi(c.y),hi(c.z),1); U.uCamB.value.set(c.x-A.x,c.y-A.y,c.z-A.z);
      const verde=on && opciones.vegetacion && h<.028; mata.visible=mataL.visible=verde; piedras.visible=on && h<.028; if (verde || piedras.visible) { haceMascara(); const [cel,n]=nivel==='alta'?[.00027,132]:nivel==='media'?[.00031,104]:[.00046,58], nl=nivel==='alta'?136:nivel==='media'?116:70; mataL.material.uniforms.uMata.value.set(.00072,nl,.00072*nl*.5); mataL.geometry.maxInstancedCount=nl*nl; C0.uMata.value.set(cel,n,cel*n*.5); mata.geometry.maxInstancedCount=n*n; const p=nivel==='baja'?26:42; piedras.material.uniforms.uMata.value.set(.0011,p,.0011*p*.5); piedras.geometry.maxInstancedCount=p*p; }
      if (ce>0 && U.uNoche.value>.02 && now-tFar>220) { tFar=now; const F=vias.faroles, m=[], x=V.foco.x*.35+c.x*.65, z=V.foco.z*.35+c.z*.65; for (let i=0;i<F.length;i+=4) { const d=(F[i]-x)**2+(F[i+2]-z)**2; if (d<.012) m.push([d,i]); } m.sort((a,b)=>a[0]-b[0]); U.uLamp.value.forEach((q,k)=>{ const i=m[k]?.[1]; if (i===undefined) q.w=0; else q.set(F[i],F[i+1]*exaggeration+.0068,F[i+2],F[i+3]); }); }
      postes.visible=on && h<.5 && vias.postes.length>0;
      // agua cercana: un cuadro de 220 m con la altura del modelo en cada punto
      if (agua) agua.mesh.renderOrder=activo ? on ? .9 : -4.5 : agua.mesh.renderOrder; M.uDatos.value=on && !V.datos ? .05 : opciones.agua; const hayA=on && h<.16 && agua && agua.mesh.visible && hondoT; M.uAguaC.value.w=0; cercaA.visible=Boolean(hayA); if (hayA) { if (aguaDe!==agua) { aguaDe=agua; if (cercaA.material) { mats.delete(cercaA.material); cercaA.material.dispose(); } const g=agua.g; cajaA.value.set(g.x0/1000,g.z0/1000,1000/(agua.ancho*agua.paso*g.cel),1000/(agua.alto*agua.paso*g.cel)); cercaA.material=material('aguac.vert','crecida.frag',{uMapa:n1(agua.mapa),uHondo:n1(hondoT),uCajaA:cajaA},{previo:G.olas+G.dulce,defines:{CERCA:1},depthWrite:false,...mezcla}); defs(cercaA.material); } const l=.110, p=l*2/110*2; M.uAguaC.value.set(Math.round(c.x/p)*p,Math.round(c.z/p)*p,l,1); }
      const ll=on && h<.4 ? V.lluvia : 0; gotas.visible=ll>.01; if (gotas.visible) { const g=gotas.material.uniforms, t=reducedMotion.matches?0:now/1000, w=U.uViento.value; g.uLluvia.value=ll; g.uVelC.value.set(...V.vel); g.uDesp.value.set(desp(w.x*.0009*t-c.x,.026),desp(-.0088*t-c.y,.018),desp(w.y*.0009*t-c.z,.026)); }
      aves.visible=on && h<.35 && U.uNoche.value<.6 && opciones.vegetacion; if (aves.visible) { const q=aves.material.uniforms.uCen.value; if (Math.hypot(q.x-c.x,q.z-c.z)>.26) q.set(c.x,Math.max(0,ground(c.x,c.z))*exaggeration,c.z); }
      const d=V.dron; dron.o.visible=Boolean(on && d); if (dron.o.visible) { dron.o.position.set(d.x,d.y,d.z); dron.o.rotation.order='YXZ'; dron.o.rotation.set(d.pit*Math.PI/180,-d.yaw*Math.PI/180,-d.rol*Math.PI/180); dron.o.scale.setScalar(.001*d.esc); dron.mh.uniforms.uGiro.value=(now*.021)%6.2832; }
      poneSenales();
    }

    // ---- calidad automática: baja un nivel si los cuadros tardan demasiado; sube una sola vez si sobra tiempo
    let cuadros=[], ultimo=0, espera=0, subido=false; const pausa=ms=>{ espera=performance.now()+ms; };
    function vigila(now) {
      const dt=now-ultimo; ultimo=now; if (opciones.modo!=='auto' || dt>2500 || dt<=0 || now<espera) return; cuadros.push(dt); if (cuadros.length<50 && !(cuadros.length>=4 && cuadros.reduce((s,v)=>s+v,0)>1300)) return; cuadros.sort((a,b)=>a-b); const m=cuadros[cuadros.length>>1]; cuadros=[]; let va=nivel;
      if (m>(nivel==='alta'?31:42)) { if (nivel==='alta') { va='media'; subido=true; } else if (nivel==='media') { va='baja'; subido=true; } else if ((P.rebaja||1)>.56) { P.rebaja=(P.rebaja||1)*.82; W=0; } } else if (m<17.8 && nivel==='media' && !subido) { va='alta'; subido=true; }
      if (va!==nivel) conNivel(va,()=>{ ajusta(); pausa(1500); avisa(); }); else pausa(400);
    }
    let avisa=()=>{};
    function cambia(c={}) { Object.assign(opciones,c); const sigue=()=>{ ajusta(); for (const m of propios.keys()) viste(m); clouds.traverse(o=>o.layers.set(2)); atenua(); dirty=true; avisa(); }; if ('modo' in c) { P.rebaja=1; W=0; cuadros=[]; pausa(2500); if (c.modo==='clasico' || fallo) quiere=activo=false; else { quiere=true; activo=listo; if (c.modo==='auto') subido=false; else if (c.modo!==nivel) { if (listo) sigue(); conNivel(c.modo,sigue); return; } } } sigue(); }

    // rellenos de predios más tenues para que no tapen el entorno
    function tenue(o,k) { const m=o.material; if (!m || !m.isMaterial || o.userData.cauce) return; if (m.userData.op===undefined) m.userData.op=m.uniforms ? m.uniforms.opacity?.value : m.opacity; if (m.userData.op===undefined) return; const v=m.userData.op*(activo ? (m.uniforms ? .6 : opciones.predios) : 1); if (m.uniforms) m.uniforms.opacity.value=v; else m.opacity=v; if (v<.995) m.transparent=true; }
    function atenua() { for (const i of [3,4,5,6]) detailLayers[i]?.traverse(o=>tenue(o,i)); }
    // capas creadas sobre la marcha (teselas de Isabela): cada cinta nueva entra con el aspecto que toca
    const matCauce=new Map();
    function adopta(i,m) { if (i===1) { const c=m.material.uniforms.tint.value, k=c.getHexString(); if (!matCauce.has(k)) { const n=material('cauce.vert','cauce.frag',{uTinte:v3(c.r,c.g,c.b)},{previo:G.olas+G.dulce,depthWrite:false,...mezcla}); defs(n); matCauce.set(k,n); } m.userData.cauce=true; propios.set(m,{real:matCauce.get(k),clasico:m.material,orden:-5.5,antes:m.renderOrder}); viste(m,0); } else if (i>=3 && i<=6) tenue(m,i); }
    const suelta=m=>propios.delete(m);

    const pv=new T.Matrix4(), negro=new T.Color(0);
    // la primera vez el navegador traduce cada sombreador para la tarjeta de este equipo. Se piden todos juntos y se traducen en los demás núcleos con el mapa plano a la vista; donde eso no se puede, uno por cuadro
    const tibia=new T.Scene(), placa=new T.Mesh(cuadro.geometry); placa.frustumCulled=false; tibia.add(placa);
    const VS=35633, FS=35632, KP=gl.getExtension('KHR_parallel_shader_compile'), TOPE=Math.max(2,Math.min(12,(navigator.hardwareConcurrency||4)-2)), semilla=new Map(), porTexto=new Map(), marcha=new Set(), nada=()=>{};
    const compila=m=>{ tibia.fog=m.vertexShader.endsWith(G['pantalla.vert'])?null:scene.fog; placa.material=m; renderer.compile(tibia,camera); }, pisa=(g,f)=>{ Object.assign(gl,g); try { f(); } finally { for (const k in g) delete gl[k]; } }, clave=p=>p[VS]+'\u0001'+p[FS]+'\u0001'+p.a, hecho=m=>Boolean(renderer.properties.get(m).program);
    function siembra(m) { // arma el texto del programa sin compilarlo y lo pide aparte
      if (!KP || semilla.has(m) || hecho(m)) return; const p={a:'',b:[]};
      try { pisa({createProgram:()=>p,createShader:t=>({t}),shaderSource:(s,x)=>{ p[s.t]=x; },compileShader:nada,getShaderParameter:()=>true,getShaderInfoLog:()=>'',attachShader:nada,bindAttribLocation:(_,i,n)=>{ p.a+=i+n; p.b.push([i,n]); },linkProgram(){ throw p; }},()=>compila(m)); return; } catch (e) { if (e!==p) throw e; }
      const k=clave(p); let q=porTexto.get(k); if (q?.usado && !renderer.info.programs.some(g=>g.program===q.g)) q=null; // ese programa ya se borró al cambiar de calidad
      if (!q) { q={k,g:gl.createProgram(),ya:false,t0:performance.now(),m}; for (const t of [VS,FS]) { const s=q[t]=gl.createShader(t); gl.shaderSource(s,p[t]); gl.compileShader(s); gl.attachShader(q.g,s); } for (const [i,n] of p.b) gl.bindAttribLocation(q.g,i,n); gl.linkProgram(q.g); porTexto.set(k,q); marcha.add(q); }
      semilla.set(m,q);
    }
    let pedidos=[]; const lista=m=>!KP || hecho(m) || Boolean(semilla.get(m)?.ya);
    function riega() { if (!KP) return; for (const q of marcha) if (gl.isContextLost() || gl.getProgramParameter(q.g,KP.COMPLETION_STATUS_KHR)) { q.ya=true; q.t1=performance.now(); marcha.delete(q); } while (pedidos.length && marcha.size<TOPE) siembra(pedidos.shift()); }
    function estrena(m,otra=false) { // el programa ya traducido pasa a ser el del material
      const q=semilla.get(m); semilla.delete(m); if (hecho(m) && !otra) return; if (!q || q.usado) { compila(m); return; } q.usado=true; const p={a:''}, P=Object.getPrototypeOf(gl);
      pisa({createProgram:()=>q.g,createShader:t=>q[t],shaderSource:(s,x)=>{ p[s===q[VS]?VS:FS]=x; },compileShader:nada,attachShader:nada,bindAttribLocation:(_,i,n)=>{ p.a+=i+n; },linkProgram(g){ if (clave(p)===q.k) return; for (const t of [VS,FS]) { P.shaderSource.call(gl,q[t],p[t]); P.compileShader.call(gl,q[t]); } P.linkProgram.call(gl,g); }},()=>compila(m));
    }
    let cola=null, resto=[], pasos=1, fallo=false; const faltan=()=>cola ? cola.length+resto.length : pasos;
    function calienta() {
      if (!cola) { const N=NIVEL[nivel]; pon(mSS,'MUESTRAS',N.ssao||7); pon(mNi,'PASOS',N.niebla); for (const m of mats) if (m!==mLuz && m!==mAO) defs(m); resto=[...[...mats].filter(m=>(!N.ssao?m!==mSS:true) && (V.on || opciones.prueba || !cercanos.has(m))),mEdP,mObP]; cola=[...pasosTejas(opciones.prueba||N.teja),()=>hacePesosSi(N.teja>512?1:.5)]; pasos=cola.length+resto.length; const deTeja=[...new Set(cola.flatMap(f=>f.usa||[]))]; pedidos=[...deTeja,...resto].sort((a,b)=>b.fragmentShader.length-a.fragmentShader.length); }
      riega(); const fin=performance.now()+(opciones.prueba?1e9:28);
      do { // las texturas van en orden; los demás, según vayan quedando
        const f=cola[0]; if (f && (f.usa||[]).every(lista)) { for (const m of f.usa||[]) estrena(m); f(); cola.shift(); continue; }
        const i=resto.findIndex(lista); if (i<0) { if (opciones.prueba && KP) { for (const q of marcha) { gl.getProgramParameter(q.g,35714); q.ya=true; } marcha.clear(); riega(); continue; } break; } estrena(resto.splice(i,1)[0]);
      } while (faltan() && performance.now()<fin);
      if (faltan()) { avisa(); return; }
      // si la tarjeta no admite algún sombreador se sigue con el mapa plano, sin perder herramientas
      if (renderer.info.programs.some(p=>p.diagnostics && p.diagnostics.runnable===false)) { fallo=true; quiere=activo=false; opciones.modo='clasico'; cambia(); return; }
      listo=activo=true; pausa(2500); cambia();
      // edificios y calles ocupadas se preparan en un rato libre para que el primer acercamiento no se trabe
      setTimeout(()=>{ if (opciones.edificios && !edListo) haceEdificios(); },900); setTimeout(()=>{ if (!ocupListo) haceOcupado(); },1900); const luego=[...cercanos]; pedidos=[...luego]; const uno=()=>{ if (!activo && !quiere) return; if (!oculta()) { riega(); const i=luego.findIndex(lista); if (i>=0) estrena(luego.splice(i,1)[0]); } if (luego.length) setTimeout(uno,120); }; setTimeout(uno,1500);
    }
    // cambio de calidad: los sombreadores de la nueva se traducen aparte y se estrenan todos a la vez, sin congelar la vista
    let turno=0; function conNivel(n,f) {
      const ya=()=>{ nivel=n; f(); }, t=++turno; if (!listo || !KP || n===nivel) { ya(); return; } const de=nivel, pares=[]; nivel=n;
      for (const m of mats) if (m!==mLuz && m!==mAO && hecho(m)) { const c=Object.assign(Object.create(Object.getPrototypeOf(m)),m,{uuid:T.MathUtils?.generateUUID?.()||T.Math.generateUUID(),defines:{...m.defines}}); defs(c); if (JSON.stringify(c.defines)!==JSON.stringify(m.defines)) pares.push([m,c]); } nivel=de;
      if (!pares.length) { ya(); return; } pedidos.push(...pares.map(p=>p[1]));
      const mira=()=>{ if (t!==turno) return; riega(); if (!pares.every(p=>semilla.has(p[1]) && lista(p[1]))) { pausa(900); setTimeout(mira,60); return; } nivel=n; for (const [m,c] of pares) { const q=semilla.get(c); semilla.delete(c); defs(m); if (q) { semilla.set(m,q); estrena(m,true); } } f(); }; mira();
    }
    function dibuja(now,scale) {
      if (quiere && !listo) calienta();
      if (!activo) { visteFigura(); for (const m of contourMeshes) m.material.opacity=1; camera.layers.mask=V.on && !V.datos ? 36 : 37; renderer.autoClear=true; renderer.setRenderTarget(null); renderer.render(scene,camera); return; }
      for (const m of contourMeshes) m.material.opacity=.6;
      vigila(now); tiempo(now); astros(now); lienzos(); haceLuz(); const N=NIVEL[nivel], d=camera.position.distanceTo(controls.target), dpx=2*Math.tan(camera.fov*Math.PI/360)/H; M.uPxM.value=dpx; M.uRizo.value=dpx*1000; E.uPantalla.value.set(W,H);
      const edif=opciones.edificios && d<16; if (edif && !edListo) haceEdificios(); for (const z of zonasEd) z.visible=edif && z.userData.c.distanceTo(camera.position)*1<Math.min(14,z.userData.r/(dpx*2.2)+3); camera.updateMatrixWorld(); fruE.setFromMatrix(pvE.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)); if (edif && !obListo) haceObras(); for (const m of obrasM) m.visible=edif && m.userData.c.distanceTo(camera.position)<(m.userData.tend?14:7); DET.cuadro(now,edif && d<3); for (const m of zonasEd) recorta(m); for (const m of obrasM) recorta(m); for (const o of DET.hechas.values()) if (o.m?.visible) recorta(o.m);
      ponCerca(now); faseOlas(); const cambio=planta(); ponNubes(); faros.visible=U.uNoche.value>.02 && d<30; if (lagunas) lagunas.visible=d<60; scene.updateMatrixWorld(); const au=scene.autoUpdate; scene.autoUpdate=false; renderer.autoClear=false;
      pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse); const inv=cieloM.material.uniforms.uPVi.value.getInverse(pv); mNi.uniforms.uPVi.value.copy(inv); mFi.uniforms.uPVi.value.copy(inv);
      visteFigura(); sombraFigura(); haceSombra(cambio); haceEspejo(W,H);
      // entorno en HDR
      camera.layers.set(1); const col=renderer.getClearColor().clone(), al=renderer.getClearAlpha(); renderer.setClearColor(negro,0); renderer.autoClear=true;
      if (msaa) { const pr=renderer.getPixelRatio(), vp=new T.Vector4(); renderer.getViewport(vp); renderer.setRenderTarget(hdr); renderer.setRenderTarget(null); renderer.setFramebuffer(msaa.f); renderer.setViewport(0,0,W/pr,H/pr); renderer.setRenderTarget(null); renderer.render(scene,camera); gl.bindFramebuffer(gl.READ_FRAMEBUFFER,msaa.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,renderer.properties.get(hdr).__webglFramebuffer); gl.blitFramebuffer(0,0,W,H,0,0,W,H,gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT,gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER,null); renderer.setFramebuffer(null); renderer.state.reset(); renderer.setViewport(vp); renderer.setRenderTarget(hdr); }
      else { renderer.setRenderTarget(hdr); renderer.render(scene,camera); }
      renderer.autoClear=false; renderer.setClearColor(col,al);
      const D=hdr.depthTexture, ss=N.ssao && opciones.oclusion && d<9;
      if (ss) { mSS.uniforms.tD.value=D; mSS.uniforms.uPix.value.set(2/W,2/H); mSS.uniforms.uFoc.value=1/(2*Math.tan(camera.fov*Math.PI/360)); mSS.uniforms.uRadio.value=.0085-.0050*U.uCerca.value; pase(mSS,P.ss); mSu.uniforms.uA.value=P.ss.texture; mSu.uniforms.uPix.value.set(2/W,2/H); pase(mSu,P.ss2); }
      const reach=d, nub=U.uNube.value; if (opciones.volumen) { const n=mNi.uniforms; n.tD.value=D; const bajo=V.on ? 1-paso(.25,2.5,V.agl) : 0; n.uAire.value=(.0070*Math.min(1,24/Math.max(1,reach))+.026*bajo)*opciones.niebla*(1+(.35+.9*bajo)*U.uMojado.value); n.uGarua.value=opciones.niebla*.62*Math.min(1.25,(.10+.62*paso(.35,.95,nub)+.45*U.uMojado.value))*(1-.55*paso(25,140,reach))*(1-.72*bajo); n.uTecNie.value=1; pase(mNi,P.ni); mSN.uniforms.uA.value=P.ni.texture; mSN.uniforms.tD.value=D; mSN.uniforms.uPix.value.set(1/P.ni.width,1/P.ni.height); mSN.uniforms.uNF.value.set(camera.near,camera.far); pase(mSN,P.ni2); }
      const F=mFi.uniforms; if (opciones.brillo && P.br.length) { let a=hdr.texture, w=W, h=H; P.br.forEach((r,i)=>{ mBa.uniforms.uA.value=a; mBa.uniforms.uPix.value.set(1/w,1/h); mBa.uniforms.uUmbral.value=i?0:(U.uNoche.value>.5?.22:.95); pase(mBa,r); a=r.texture; w=r.width; h=r.height; }); let s=P.br[P.br.length-1]; for (let i=P.br.length-2;i>=0;i--) { mSb.uniforms.uA.value=s.texture; mSb.uniforms.uB.value=P.br[i].texture; mSb.uniforms.uPix.value.set(1/s.width,1/s.height); mSb.uniforms.uMez.value=.86; pase(mSb,P.sb[i]); s=P.sb[i]; } F.tB.value=s.texture; F.uBloom.value=.15+.12*U.uNoche.value; } else F.uBloom.value=0;
      const expo=1.42/(.40+.62*Math.max(.10,Math.sin(Math.max(0,elevSol)*Math.PI/180)))*(1+.80*paso(.35,1,U.uNoche.value))*(1+.16*Math.pow(nub,2))*opciones.exposicion; F.tH.value=hdr.texture; F.tD.value=D; F.tN.value=P.ni2.texture; F.tO.value=ss?P.ss2.texture:hdr.texture; F.uPix.value.set(1/W,1/H); F.uPixN.value.set(1/P.ni.width,1/P.ni.height); F.uExpo.value=expo; F.uTecACES.value=+opciones.aces; F.uTecSS.value=ss?1:0; F.uTecNie.value=+opciones.volumen; F.uFXAA.value=msaa?0:1; F.uCapasF.value=V.on && !V.datos ? 0 : sat.open?.9:1;
      renderer.setRenderTarget(null); renderer.autoClear=true; cuadro.material=mFi; renderer.render(escP,camP); renderer.autoClear=false;
      // datos: colores exactos, con la profundidad del entorno
      const hz=U.uHoriz.value, tn=v=>{ v*=expo*.9; return Math.pow(Math.min(1,v/(v+.42)*1.18),1/2.2)*.86; }; scene.fog.color.setRGB(tn(hz.x),tn(hz.y),tn(hz.z)); camera.layers.mask=V.on && !V.datos ? 32 : 33; renderer.render(scene,camera); renderer.autoClear=true; scene.autoUpdate=au; camera.layers.mask=39;
    }
    // memoria: la isla que no está a la vista devuelve casi todo lo que ocupa en la tarjeta gráfica; se vuelve a subir al mostrarla
    function duerme() {
      for (const k of ['ss','ss2','ni','ni2']) { P[k]?.dispose(); P[k]=null; } P.br?.forEach(r=>r.dispose()); P.sb?.forEach(r=>r.dispose()); P.br=[]; P.sb=[]; hdr?.dispose(); hdr=null; espejoRT?.dispose(); espejoRT=null; sombraRT?.dispose(); sombraRT=null; yoRT?.dispose(); yoRT=null; U.uYo.value=null; U.uYoC.value.w=0; firmaS=''; M.uSombraR.value=0; if (msaa) { gl.deleteFramebuffer(msaa.f); gl.deleteRenderbuffer(msaa.c); gl.deleteRenderbuffer(msaa.d); msaa=null; } W=H=0;
      const suelto=v=>{ if (v && v.isTexture && v!==tejas) v.dispose(); };
      scene.traverse(o=>{ o.geometry?.dispose(); for (const m of [].concat(o.material||[])) { for (const v of Object.values(m)) suelto(v); if (m.uniforms) for (const u of Object.values(m.uniforms)) suelto(u?.value); } });
      for (const r of [luz,ao,pesos,pesos2]) r?.dispose(); firmaLuz=firmaAO=''; pesosF=0; if (tejas) { gl.deleteTexture(renderer.properties.get(tejas).__webglTexture); renderer.properties.remove(tejas); tejas=null; U.uTej.value=null; tejaN=0; }
      renderer.state.reset(); renderer.setDrawingBufferSize(2,2,1); cuadros=[];
    }
    function despierta() { pausa(3000); cambia(); }
    cambia(lenta?{modo:'clasico'}:opciones.modo!=='auto'?{modo:opciones.modo}:{});
    return {V,lenta,INF,DET,troncos,obrasYa(){ if (!obListo) haceObras(); },sombraYa(){ firmaS=''; },ambiente:()=>({viento:Math.hypot(U.uViento.value.x,U.uViento.value.y),noche:U.uNoche.value}),edis,edificiosYa(){ if (!edListo) haceEdificios(); },img:{alb:iAlb,par:iPar,caja:R.caja},suelo(x,z){ const i=Math.floor((x/width+.5)*matW), j=Math.floor((z/depth+.5)*matH); return i<0||j<0||i>=matW||j>=matH ? 0 : codigo[j*matW+i]; },senalesM,clasico:m=>propios.get(m)?.clasico,caladoEn(x,z){ if (!hondoT || !agua) return 0; const g=agua.g, p=agua.paso*g.cel/1000, W=hondoT.image.width, H=hondoT.image.height, d=hondoT.image.data, u=(x-g.x0/1000)/p-.5, v=(z-g.z0/1000)/p-.5, i=Math.floor(u), j=Math.floor(v), a=u-i, b=v-j, q=(c,f)=>c<0||f<0||c>=W||f>=H?0:d[(f*W+c)*4]/255, r=(q(i,j)*(1-a)+q(i+1,j)*a)*(1-b)+(q(i,j+1)*(1-a)+q(i+1,j+1)*a)*b; return r*r*3; },get activo(){ return activo; },get previsto(){ return quiere; },get fallo(){ return fallo; },get avance(){ return quiere && !listo ? 1-faltan()/pasos : 1; },get tiempos(){ return [...porTexto.values()].map(q=>[q.m.fragmentShader.length,Math.round((q.t1||0)-q.t0),Math.round(q.t0)]); },semillas:porTexto,apto:true,get nivel(){ return nivel; },tarjeta,opciones,cambia,pinta:dibuja,duerme,despierta,viasReales:()=>activo&&opciones.vias==='real',adoptaRio,adoptaAgua,adoptaMas,adoptaPano,adopta,suelta,hondo,atenua,get hora(){ return horaLocal; },get elevacion(){ return elevSol; },avisar(f){ avisa=f; },U,M,N:NIVEL,bosques,zonasEd,vias,renderInfo:()=>renderer.info.render,plantaYa(){ camV.p.set(1e9,0,0); return planta(); },mats};
  })();
  if (!REAL.previsto) { $('contourLayer').value='rain'; $('contourLayer').dispatchEvent(new Event('change')); }
  if (REAL.apto) { detailLayers[1].traverse(m=>{ if (m.isMesh) REAL.adopta(1,m); }); for (const m of liveMeshes.values()) REAL.adoptaRio(m); if (agua) { REAL.adoptaAgua(agua); pintarAgua(); } }
  // ---------------------------------------------------------------- panel del entorno realista
  (()=>{
    const TEC=[['ruido','Procedural Noise','Ruido por capas: copas de Scalesia, matas, pasto, grietas de lava, arena, áridos y losas de cada vía.'],['normales','Normal Mapping','Relieve fino del DTM y de cada textura: ladera, corteza de lava, adoquín, rodadas y olas.'],['rugosidad','Roughness Map','Mate en arena y lastre, satinada en lava y hojas, y brillante donde ha llovido.'],['oclusion','Ambient Occlusion','Quebradas, calderas, huecos entre copas y pie de los muros más oscuros.'],['sombras','Soft Directional Shadows','Sombra suave del relieve, los árboles y los edificios según la hora del sol.'],['sss','Subsurface Scattering','Luz que atraviesa hojas y pasto, la cresta de las olas y el borde de las nubes.'],['reflejo','Planar Reflection','El mar refleja la isla y el cielo; ríos, charcas y lagunas reflejan el cielo.'],['causticas','Water Caustics','Redes de luz en el fondo somero, las lagunas y el agua fuera del cauce.'],['borde','Fresnel Rim Light','Contraluz en crestas, copas y fachadas, y reflejo rasante del agua.'],['volumen','Volumetric Fog','Bruma marina con la distancia y garúa pegada a las laderas de barlovento.'],['brillo','Emissive Bloom','Resplandor del sol en el agua y, de noche, de ventanas y alumbrado.'],['aces','ACES Tone Mapping','Curva de cine para que no se quemen las playas ni se cierren las sombras.']];
    const o=REAL.opciones, marcarHora=()=>{ const h=o.horaDatos?REAL.hora:o.hora, m=Math.round(h*60); $('rHoraV').value=String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0'); }, pct=v=>Math.round(v*100)+' %', num=v=>v.toLocaleString('es-EC',{maximumFractionDigits:2});
    if (!REAL.apto) { $('rAviso').hidden=false; $('rAviso').textContent='Tu navegador o tu tarjeta gráfica no admiten WebGL 2 con color de alta precisión. Se muestra el mapa de antes, con todas sus herramientas.'; $('rCuerpo').hidden=true; return; }
    for (const [k,n,t] of TEC) { const l=document.createElement('label'), i=document.createElement('input'), d=document.createElement('div'); i.type='checkbox'; i.checked=o[k]; i.id='rTec_'+k; i.addEventListener('change',()=>REAL.cambia({[k]:i.checked})); d.innerHTML='<b>'+n+'</b><span>'+t+'</span>'; l.append(i,d); $('rLista').append(l); }
    // con luz real el sombreado pintado del relieve sobra: se apaga solo y vuelve con el mapa de antes
    const relieve=treeRows[7], carga=$('realCarga'); let antes=false, porMi=false;
    function sombreado(real) { if (!relieve || (real ? !relieve.node.checked : !porMi)) return; porMi=real; relieve.node.checked=!real; relieve.label.querySelector('input').checked=!real; dirty=true; }
    renderer.domElement.addEventListener('webglcontextlost',()=>{ $('status').textContent='El navegador reinició la tarjeta gráfica. Vuelve a cargar la página y elige una calidad más baja en Entorno.'; $('status').hidden=false; });
    function estado() {
      if (REAL.fallo) { $('rAviso').hidden=false; $('rAviso').textContent='Tu tarjeta gráfica no pudo preparar el entorno realista. Se muestra el mapa de antes, con todas sus herramientas.'; $('rCuerpo').hidden=true; }
      const act=REAL.activo, av=REAL.avance; if (act!==antes) { antes=act; sombreado(act); }
      carga.hidden=av>=1; if (av<1) { carga.textContent='Preparando el entorno realista · '+Math.round(av*100)+' %'; $('rNivel').textContent=carga.textContent; return; } $('rCalidad').value=o.modo; $('rOpciones').hidden=!act; $('rNivel').textContent=!act ? 'Mapa plano con los colores de QGIS.' : o.modo==='auto' ? 'Ahora: calidad '+REAL.nivel+'. Baja sola si el mapa va lento.' : '';
      $('rHora').value=o.hora; $('rHora').disabled=o.horaDatos; $('rHoraDatos').checked=o.horaDatos; $('rVias').value=o.vias; $('rEdificios').checked=o.edificios; $('rVegetacion').checked=o.vegetacion;
      for (const [id,k,f] of [['rPredios','predios',pct],['rAgua','agua',pct],['rNiebla','niebla',pct],['rExpo','exposicion',num]]) { $(id).value=o[k]; $(id+'V').value=f(o[k]); } marcarHora();
      document.body.classList.toggle('real',act);
    }
    $('rCalidad').addEventListener('change',()=>REAL.cambia({modo:$('rCalidad').value})); $('rVias').addEventListener('change',()=>REAL.cambia({vias:$('rVias').value}));
    $('rHora').addEventListener('input',()=>{ o.hora=Number($('rHora').value); marcarHora(); }); $('rHoraDatos').addEventListener('change',()=>{ o.horaDatos=$('rHoraDatos').checked; $('rHora').disabled=o.horaDatos; marcarHora(); });
    for (const [id,k] of [['rEdificios','edificios'],['rVegetacion','vegetacion']]) $(id).addEventListener('change',()=>REAL.cambia({[k]:$(id).checked}));
    for (const [id,k,f] of [['rPredios','predios',pct],['rAgua','agua',pct],['rNiebla','niebla',pct],['rExpo','exposicion',num]]) $(id).addEventListener('input',()=>{ o[k]=Number($(id).value); $(id+'V').value=f(o[k]); if (k==='agua') REAL.M.uDatos.value=o.agua; if (k==='predios') { REAL.atenua(); dirty=true; } });
    $('rCerrar').addEventListener('click',()=>{ openToolPanel(null); $('realToggle').focus(); });
    window.addEventListener('keydown',e=>{ if (!$('realPanel').hidden && !attributeDialog.open && e.key==='Escape') $('rCerrar').click(); });
    REAL.avisar(estado); setInterval(()=>{ if (!$('realPanel').hidden && o.horaDatos) marcarHora(); },1000);
    // muestras de la leyenda: el mismo aspecto que en el mapa
    const muestra=(f)=>{ const c=document.createElement('canvas'); c.width=138; c.height=48; f(c.getContext('2d'),138,48); return c; }; let s=5; const az=()=>(s=(s*16807)%2147483647)/2147483647;
    const grano=(x,w,h,c,n,r)=>{ for (let i=0;i<n;i++) { const v=az(); x.fillStyle=c[Math.floor(az()*c.length)]; x.globalAlpha=.25+.5*v; x.beginPath(); x.arc(az()*w,az()*h,r*(.4+v),0,7); x.fill(); } x.globalAlpha=1; };
    const pisos={asfalto:(x,w,h)=>{ x.fillStyle='#55554f'; x.fillRect(0,0,w,h); grano(x,w,h,['#6b6b64','#3f3f3c'],500,1.2); x.fillStyle='#e8e6da'; x.fillRect(0,5,w,2); x.fillRect(0,h-7,w,2); x.fillStyle='#e2a92b'; for (let i=4;i<w;i+=34) x.fillRect(i,h/2-1.5,20,3); },adoquin:(x,w,h)=>{ x.fillStyle='#5d564c'; x.fillRect(0,0,w,h); for (let j=0,f=0;j<h+8;j+=10.4,f++) for (let i=f%2?0:-6;i<w+8;i+=12) { const g=130+az()*42; x.fillStyle='rgb('+g+','+(g-6)+','+(g-16)+')'; x.beginPath(); for (let k=0;k<6;k++) x.lineTo(i+6+6.2*Math.sin(k*1.0472),j+6.2*Math.cos(k*1.0472)); x.fill(); } },hormigon:(x,w,h)=>{ x.fillStyle='#aaa79c'; x.fillRect(0,0,w,h); grano(x,w,h,['#bdb9ad','#918e84'],300,1.6); x.fillStyle='#6d6a62'; for (let i=44;i<w;i+=46) x.fillRect(i,0,1.6,h); x.fillRect(0,h/2,w,1.4); },lastre:(x,w,h)=>{ x.fillStyle='#8a5f49'; x.fillRect(0,0,w,h); grano(x,w,h,['#a87a60','#6b4636','#b89078'],700,2); },tierra:(x,w,h)=>{ x.fillStyle='#8a7150'; x.fillRect(0,0,w,h); grano(x,w,h,['#a28a66','#6d5638'],420,2); x.fillStyle='#b39a74aa'; x.fillRect(0,9,w,8); x.fillRect(0,h-17,w,8); x.fillStyle='#5f7a3a'; grano(x,w,10,['#5f7a3a'],60,2); x.save(); x.translate(0,h/2-5); grano(x,w,10,['#5f7a3a','#6f8c46'],90,2.4); x.restore(); },arena:(x,w,h)=>{ x.fillStyle='#d9c9a2'; x.fillRect(0,0,w,h); grano(x,w,h,['#e8dcbc','#bfae86'],500,1.2); }};
    const NS=['asfalto','adoquin','hormigon','lastre','tierra','arena','tierra','tierra'], NT=['asfalto','adoquín','hormigón','lastre','tierra','arena','madera','roca'], TIPOS=['Vía primaria','Vía secundaria','Vía terciaria','Calle residencial','Vía local sin clasificar','Vía de servicio','Camino rural o de tierra','Sendero o calle peatonal','Calle de convivencia'], km=new Map();
    for (const {p,t,s:u} of REAL.vias.tramos) { let l=0; for (let i=2;i<p.length;i+=2) l+=Math.hypot(p[i]-p[i-2],p[i+1]-p[i-1]); const m=km.get(t)||km.set(t,new Map()).get(t); m.set(u,(m.get(u)||0)+l/1000); }
    const leyendaVias=cartographyLegendGroups[2].querySelector('ul'), clasica=[...leyendaVias.children], realista=[];
    for (const [t,m] of [...km].sort((a,b)=>a[0]-b[0])) { const l=[...m].sort((a,b)=>b[1]-a[1]).filter(([,v],i)=>!i||v>.4), tot=l.reduce((a,[,v])=>a+v,0), texto=TIPOS[t]+': '+l.map(([u,v])=>NT[u]+(l.length>1?' '+Math.round(v/tot*100)+' %':'')).join(', '); const li=document.createElement('li'), c=muestra(pisos[NS[l[0][0]]]), x=document.createElement('span'); x.textContent=texto; li.append(c,x); $('rVial').append(li);
      const e=document.createElement('li'), i=document.createElement('span'); i.className='legend-symbol via'; i.style.setProperty('--symbol','url('+c.toDataURL()+') center/auto 100%'); e.append(i,document.createTextNode(texto)); realista.push(e); }
    for (const [n,a,b] of [['Bosque húmedo: copas de Scalesia y árboles introducidos','#2f5a24','#6e9a45'],['Matorral y bosque seco, con Opuntia en la zona baja','#6f7446','#a5a06d'],['Pasto, helechos y cultivos','#6f9443','#a3b865'],['Lava y roca volcánica','#3a322d','#6a5a50'],['Manglar','#2c5a37','#4f7d43'],['Playa de arena','#d9c9a2','#efe6cb'],['Agua dulce y lagunas','#24545a','#6fa7a5']]) { const li=document.createElement('li'), x=document.createElement('span'); x.textContent=n; li.append(muestra((q,w,h)=>{ q.fillStyle=a; q.fillRect(0,0,w,h); grano(q,w,h,[b,a],420,4); }),x); $('rSuelo').append(li); }
    let modoL=null; setInterval(()=>{ const r=REAL.viasReales(); if (r===modoL) return; modoL=r; leyendaVias.replaceChildren(...(r?realista:clasica)); },400);
    estado();
  })();
  // ---------------------------------------------------------------- infraestructura: panel, ficha y nombres
  const INFRA=(()=>{
    const D=REAL.INF, I=atlas.infra, nada={cuadro(){}}; if (!D) { $('infraToggle').hidden=true; return nada; }
    const nf=(v,d=1)=>v.toLocaleString('es-EC',{minimumFractionDigits:d,maximumFractionDigits:d}), ent=v=>Math.round(v).toLocaleString('es-EC'), O=REAL.opciones, tipos=[...D.tipo.values()], esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    const TECHO=['','Losa de hormigón','Teja','Zinc o plancha metálica','Otro material'], CANCHA=['','Fútbol','Básquet o uso múltiple','Tenis','Vóley','Fútbol, césped sintético','Otro uso','Pista atlética'], forma=b=>b.k||b.t;
    for (let i=0;i<D.n;i++) if (!D.hb[i]) D.tipo.get(D.t[i]).n++; for (const b of D.ob) D.tipo.get(b.t).n++;
    const superficie=p=>Math.abs(p.reduce((s,q,i)=>{ const v=p[(i+1)%p.length]; return s+q[0]*v[1]-v[0]*q[1]; },0))/2, centro=i=>{ const p=D.p[i]; return [p.reduce((s,q)=>s+q[0],0)/p.length,p.reduce((s,q)=>s+q[1],0)/p.length]; }, cen0=b=>b.c||[b.p.reduce((s,v,i)=>i%2?s:s+v,0)/(b.p.length/2),b.p.reduce((s,v,i)=>i%2?s+v:s,0)/(b.p.length/2)];
    // fichas con nombre: sirven para buscar, listar y rotular
    const PR=I.prioridad||{}, lugares=[]; const visto=new Set();
    for (let i=0;i<D.n;i++) if (D.nom[i] && !D.hb[i]) { const n=I.nombres[D.nom[i]], c=centro(i), k=n+'|'+Math.round(c[0]/60)+'|'+Math.round(c[1]/60); if (visto.has(k)) continue; visto.add(k); lugares.push({n,t:D.t[i],c,e:i,h:D.h[i]/100,m:superficie(D.p[i])}); }
    for (const b of D.ob) { const c=cen0(b); if (b.n) { const k=b.n+'|'+Math.round(c[0]/60)+'|'+Math.round(c[1]/60); if (visto.has(k)) continue; visto.add(k); } const F=forma(b); if (b.n || ![33,34,40].includes(b.t)) lugares.push({n:b.n||D.tipo.get(b.t).nombre+(F===30&&b.s?' · '+CANCHA[b.s].toLowerCase():''),t:b.t,c,o:b,h:F===33?(b.hb||0)+b.h:F===44?b.h+8:F===45?b.h+2:2,sin:!b.n}); }
    lugares.sort((a,b)=>(a.sin?1:0)-(b.sin?1:0)||a.n.localeCompare(b.n,'es'));
    const cerca=c=>{ let b='', m=1e9; for (const l of atlas.real.lugares) { const d=Math.hypot(l.x-c[0],l.z-c[1]); if (d<m) { m=d; b=l.n.split(' · ')[0]; } } return m<4500 && !/^Punto/.test(b) ? b : 'Zona rural'; };
    function ir(l) { const r=l.o?.w ? Math.max(l.o.w,l.o.l) : l.o?.p ? Math.max(30,Math.sqrt(l.o.p.length)*12) : 45, d=Math.min(.7,Math.max(.13,r*.0042)); if (!D.tipo.get(l.t).ver) { ver(l.t,true); lista(); } if (!(O.modo!=='clasico')) REAL.cambia({modo:'auto'}); if (innerWidth<760) openToolPanel(null); volarA(l.c[0]/1000,l.c[1]/1000,d); setTimeout(()=>abre(l.o?{o:l.o}:{e:l.e}),260); }
    // ---- visibilidad y color
    function ver(id,v) { D.tipo.get(id).ver=v; D.pal[id*4+3]=v?255:0; D.tex.needsUpdate=true; REAL.sombraYa(); }
    let meta=0; function modo(v,otro) { meta=v; for (const b of $('iModo').children) b.setAttribute('aria-pressed',String(!otro && +b.dataset.tipo===v)); }
    for (const b of $('iModo').children) b.addEventListener('click',()=>{ INUN?.pon(false); modo(+b.dataset.tipo); });
    const boton=(l)=>{ const li=document.createElement('li'), b=document.createElement('button'); b.type='button'; b.innerHTML=esc(l.n)+'<small>'+esc(D.tipo.get(l.t).nombre)+' · '+esc(cerca(l.c))+'</small>'; b.addEventListener('click',()=>ir(l)); li.append(b); return li; };
    let abierto=null; function lista() {
      const F=document.createDocumentFragment(); let g='';
      for (const t of tipos) { if (!t.n) continue; if (t.grupo!==g) { g=t.grupo; const h=document.createElement('h3'); h.textContent=g; F.append(h); }
        const f=document.createElement('div'); f.className='i-tipo'+(t.ver?'':' no'); f.style.setProperty('--c',t.color); const c=document.createElement('input'), i=document.createElement('i'), b=document.createElement('button'), n=document.createElement('b'), L=lugares.filter(l=>l.t===t.id); c.type='checkbox'; c.checked=t.ver; c.setAttribute('aria-label','Mostrar '+t.nombre); c.addEventListener('change',()=>{ ver(t.id,c.checked); f.classList.toggle('no',!c.checked); }); b.type='button'; b.textContent=t.nombre; if (L.length) { b.setAttribute('aria-expanded',String(abierto===t.id)); b.title='Ver la lista'; } b.addEventListener('click',()=>{ if (!L.length) { solo(t.id); return; } abierto=abierto===t.id?null:t.id; lista(); }); n.textContent=ent(t.n); f.append(c,i,b,n); F.append(f);
        if (abierto===t.id) { const u=document.createElement('ul'); u.className='i-lista'; for (const l of L.slice(0,150)) u.append(boton(l)); F.append(u); } }
      const e=$('infraPanel').scrollTop; $('iTipos').replaceChildren(F); $('infraPanel').scrollTop=e;
    }
    function solo(id) { const unico=tipos.every(t=>t.ver===(t.id===id)||!t.n); for (const t of tipos) ver(t.id,unico||t.id===id); lista(); }
    $('iTodos').addEventListener('click',()=>{ for (const t of tipos) ver(t.id,true); abierto=null; lista(); });
    const llano=t=>t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); $('iBusca').addEventListener('input',()=>{ const q=llano($('iBusca').value.trim()), u=$('iHallados'); u.replaceChildren(); if (q.length<2) { u.hidden=true; return; } const r=lugares.map(l=>{ const n=llano(l.n), k=n.startsWith(q)?0:n.includes(' '+q)?1:n.includes(q)?2:llano(D.tipo.get(l.t).nombre).includes(q)?3:9; return [k+(l.sin?.5:0),l]; }).filter(a=>a[0]<9).sort((a,b)=>a[0]-b[0]).slice(0,30).map(a=>a[1]); u.hidden=false; if (r.length) u.append(...r.map(boton)); else { const li=document.createElement('li'); li.className='muted'; li.textContent='Nada con ese nombre.'; u.append(li); } });
    $('iBusca').addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter') $('iHallados').querySelector('button')?.click(); });
    $('iTotal').textContent=ent(tipos.reduce((s,t)=>s+t.n,0))+' elementos'; $('iCruce').innerHTML=I.cruce||''; $('iFuentes').innerHTML=I.fuentes||''; lista();
    $('iCerrar').addEventListener('click',()=>{ openToolPanel(null); $('infraToggle').focus(); });
    window.addEventListener('keydown',e=>{ if (e.key!=='Escape') return; if (!ficha.hidden) cierra(); else if (!$('infraPanel').hidden && !attributeDialog.open) $('iCerrar').click(); });
    // ---- índice por celdas de 40 m para saber qué se pulsa
    const CEL=40, cel=new Map(), kc=(i,j)=>i*100003+j; let conI=false;
    function indice() { if (conI) return; conI=true; REAL.edificiosYa(); REAL.obrasYa(); const mete=(x0,z0,x1,z1,o)=>{ for (let j=Math.floor(z0/CEL);j<=Math.floor(z1/CEL);j++) for (let i=Math.floor(x0/CEL);i<=Math.floor(x1/CEL);i++) { const k=kc(i,j); let l=cel.get(k); if (!l) cel.set(k,l=[]); l.push(o); } };
      REAL.edis.forEach(e=>{ let a=1e9,b=1e9,c=-1e9,d=-1e9; for (const [x,z] of e.p) { a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); } mete(a,b,c,d,{e:e.i,p:e.p,b:[a,b,c,d],y:e.y,H:e.h}); });
      for (const b of D.ob) { let p; const F=forma(b), rr=F===44?2.4:F===45?1.9:b.r; if (rr) p=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[b.c[0]+u*rr,b.c[1]+v*rr]); else if (b.w && b.c) { const ca=Math.cos(b.a||0), sa=Math.sin(b.a||0); p=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[b.c[0]+u*b.w/2*ca-v*b.l/2*sa,b.c[1]+u*b.w/2*sa+v*b.l/2*ca]); } else p=Array.from({length:b.p.length/2},(_,i)=>[b.p[i*2],b.p[i*2+1]]); let a=1e9,q=1e9,c=-1e9,d=-1e9; for (const [x,z] of p) { a=Math.min(a,x); q=Math.min(q,z); c=Math.max(c,x); d=Math.max(d,z); } mete(a,q,c,d,{o:b,p,b:[a,q,c,d],y:b.y0||0,H:b.H||.2,plano:D.tend(b)}); } }
    const dentro=(p,x,z)=>{ let s=false; for (let i=0,j=p.length-1;i<p.length;j=i++) { const [a,b]=p[i],[c,d]=p[j]; if ((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) s=!s; } return s; };
    const tipoDe=o=>o.o?o.o.t:D.t[o.e], rv=new T.Vector3();
    function pulsa(px,py) { indice(); rv.set(2*px/innerWidth-1,1-2*py/innerHeight,.5).unproject(camera).sub(camera.position).normalize(); const o=camera.position; let t=0; if (o.y>1.2 && rv.y<0) t=Math.max(0,(o.y-1.2)/-rv.y);
      for (let k=0;k<9000 && t<40;k++) { const x=o.x+rv.x*t, y=o.y+rv.y*t, z=o.z+rv.z*t, g=Math.max(0,ground(x,z))*exaggeration, X=x*1000, Z=z*1000; if (y<g+.045) { const l=cel.get(kc(Math.floor(X/CEL),Math.floor(Z/CEL))); if (l) { let mejor=null; for (const q of l) { if (q.plano || !D.tipo.get(tipoDe(q)).ver) continue; const [a,b,c,d]=q.b; if (X<a||X>c||Z<b||Z>d) continue; if (y<=q.y*exaggeration+q.H/1000+.0001 && dentro(q.p,X,Z) && (!mejor||q.H>mejor.H)) mejor=q; } if (mejor) return mejor; if (y<=g) { let m=null; for (const q of l) if (q.plano && D.tipo.get(tipoDe(q)).ver && dentro(q.p,X,Z) && (!m||(q.b[2]-q.b[0])<(m.b[2]-m.b[0]))) m=q; return m||INUN?.tramo(X,Z)||null; } } if (y<=g) return INUN?.tramo(X,Z)||null; } t+=Math.max(.0004,Math.min((y-g-.045)*.6,t*.0016,.05)); } return null; }
    // ---- resalte y ficha
    const sel=new T.Group(); scene.add(sel); const mSel=new T.MeshBasicMaterial({color:0xffd768,transparent:true,opacity:.34,depthWrite:false,side:T.DoubleSide,fog:false}), mLin=new T.LineBasicMaterial({color:0xffe9a8,fog:false}); let cual=null;
    function marca(q) { for (const m of sel.children) m.geometry.dispose(); sel.remove(...sel.children); cual=q; if (!q) return; const p=q.p, y0=q.y*exaggeration, h=(q.H+.12)/1000, P=[], L=[], cx=p.reduce((s,a)=>s+a[0],0)/p.length, cz=p.reduce((s,a)=>s+a[1],0)/p.length, r=p.map(([x,z])=>{ const d=Math.hypot(x-cx,z-cz)||1, k=(d+.18)/d; return [(cx+(x-cx)*k)/1000,(cz+(z-cz)*k)/1000]; }), pie=a=>q.plano?Math.max(0,ground(...a))*exaggeration+.0006:Math.min(y0,Math.max(0,ground(...a))*exaggeration), alto=a=>q.plano?pie(a)+.0004:y0+h;
      r.forEach((a,i)=>{ const b=r[(i+1)%r.length]; if (!q.plano) P.push(a[0],pie(a),a[1],b[0],pie(b),b[1],a[0],alto(a),a[1],a[0],alto(a),a[1],b[0],pie(b),b[1],b[0],alto(b),b[1]); L.push(a[0],alto(a),a[1],b[0],alto(b),b[1]); if (!q.plano) L.push(a[0],pie(a),a[1],a[0],alto(a),a[1],a[0],pie(a),a[1],b[0],pie(b),b[1]); }); if (!q.plano) for (const t of T.ShapeUtils.triangulateShape(r.map(a=>new T.Vector2(a[0],a[1])),[])) for (const i of t) P.push(r[i][0],y0+h,r[i][1]);
      const g=(d)=>{ const o=new T.BufferGeometry(); o.setAttribute('position',new T.Float32BufferAttribute(d,3)); return o; }, a=new T.LineSegments(g(L),mLin); a.renderOrder=61; a.frustumCulled=false; if (P.length) { const m=new T.Mesh(g(P),mSel); m.renderOrder=60; m.frustumCulled=false; sel.add(m); } sel.add(a); }
    const ficha=document.createElement('aside'); ficha.id='fichaInfra'; ficha.hidden=true; ficha.setAttribute('role','status'); document.body.append(ficha); function cierra() { ficha.hidden=true; marca(null); }
    const ORI=['Medida en el modelo de superficie de 1 m','Estimada con los pisos del catastro','Estimada con edificaciones parecidas','Medida en el levantamiento con dron de Puerto Ayora (5 cm)'], RES=I.respaldo||[];
    function abre(q,px,py) {
      indice(); let r=q; if (!q.p) { for (const l of cel.values()) { const m=l.find(z=>q.o?z.o===q.o:z.e===q.e); if (m) { r=m; break; } } if (!r.p) return; } const f=[], t=r.via||D.tipo.get(tipoDe(r)); let n='', nota='';
      if (r.via) { n=r.n; f.push(...r.f); nota=r.nota; }
      else if (r.o) { const b=r.o, F=forma(b); n=b.n||''; if (F===30) f.push(['Deporte',CANCHA[b.s]||'Sin identificar']); if (b.w&&b.l) f.push(['Tamaño',nf(b.l)+' × '+nf(b.w)+' m']); else if (b.p) { const a=Math.abs(r.p.reduce((s,q2,i)=>{ const v=r.p[(i+1)%r.p.length]; return s+q2[0]*v[1]-v[0]*q2[1]; },0))/2; f.push(['Área',a>9999?nf(a/10000,2)+' ha':ent(a)+' m²']); }
        if (F===33) f.push(['Diámetro',nf(b.r*2)+' m'],['Alto',nf(b.h)+' m']); if (F===33 && b.hb) f.push(['Sobre el suelo a',nf(b.hb)+' m']); if (F===44) f.push(['Eje del rotor a',nf(b.h,0)+' m'],['Diámetro del rotor',nf(b.r*2,0)+' m']); if (F===45) f.push(['Alto',nf(b.h,0)+' m']); if (F===36) f.push(['Tablero',nf(b.h||1.8)+' m s. n. m.']); if (b.cota!==undefined) f.push(['Cota del terreno',nf(b.cota)+' m']); nota=b.f||''; }
      else { const i=r.e, a=Math.abs(r.p.reduce((s,q2,k)=>{ const v=r.p[(k+1)%r.p.length]; return s+q2[0]*v[1]-v[0]*q2[1]; },0))/2; n=I.nombres[D.nom[i]]||''; f.push(['Altura',nf(D.h[i]/100)+' m'],['Pisos',String(D.pisos[i]||'—')],['Planta',ent(a)+' m²'],['Cota del terreno',nf(D.cota[i]/10)+' m'],['Cota del techo',nf(D.cota[i]/10+D.h[i]/100)+' m']); if (D.mat[i]&7) f.push(['Techo',TECHO[D.mat[i]&7]]); if (D.gid[i]) f.push(['Edificaciones_SCX','gid '+D.gid[i]]); nota=ORI[D.fl[i]&3]+'. '+(RES[D.fl[i]>>2&15]||'')+(D.fl[i]>>6&1?' Uso estimado, falta confirmarlo.':''); }
      ficha.innerHTML='<button type="button" aria-label="Cerrar ficha">×</button><h3>'+esc(n||t.nombre)+'</h3><div class="f-tipo" style="--c:'+t.color+'"><i></i>'+esc(n?t.nombre:'Sin nombre registrado')+'</div>'+(w=>w?'<div class="f-agua '+w.c+'">'+esc(w.t)+(w.s?'<small>'+esc(w.s)+'</small>':'')+'</div>':'')(INUN?.ficha(r))+'<dl>'+f.map(([a,b])=>'<dt>'+a+'</dt><dd>'+esc(b)+'</dd>').join('')+'</dl>'+(nota?'<p>'+esc(nota)+'</p>':''); ficha.querySelector('button').addEventListener('click',cierra); ficha.hidden=false; marca(r);
      const pc=px===undefined; if (pc) { px=innerWidth*.5+30; py=innerHeight*.5; } const w=ficha.offsetWidth; let lim=[...document.querySelectorAll('.panel:not([hidden])')].map(e=>e.getBoundingClientRect()).filter(q2=>q2.width>40&&q2.height>80&&q2.left>innerWidth*.3).reduce((m,q2)=>Math.min(m,q2.left),innerWidth); if (lim<w+30) lim=innerWidth; let fx=px+16; if (fx+w>lim-10) fx=px-46-w; if (fx<10) fx=Math.max(10,lim-w-10); if (innerWidth<560) { fx=(innerWidth-w)/2; if (pc) py=92+ficha.offsetHeight/2; } ficha.style.left=fx+'px'; ficha.style.top=Math.max(10,Math.min(innerHeight-ficha.offsetHeight-10,py-ficha.offsetHeight/2))+'px';
    }
    let ap=null; renderer.domElement.addEventListener('pointerdown',e=>{ ap=e.button?null:[e.clientX,e.clientY]; }); renderer.domElement.addEventListener('pointerup',e=>{ if (!ap || Math.hypot(e.clientX-ap[0],e.clientY-ap[1])>6 || document.body.classList.contains('measuring') || document.body.classList.contains('vuelo')) return; if (pulsado!==null || !O.edificios || !REAL.activo || camera.position.distanceTo(controls.target)>9) { if (!ficha.hidden) cierra(); return; } const q=pulsa(e.clientX,e.clientY); if (q) abre(q,e.clientX,e.clientY); else cierra(); });
    // ---- nombres sobre el mapa
    const capaR=document.createElement('div'); capaR.id='infraRotulos'; capaR.setAttribute('aria-hidden','true'); $('labels').after(capaR); const pool=[], v=new T.Vector3(); let tR=0, conR=true; $('iRotulos').addEventListener('change',()=>{ conR=$('iRotulos').checked; }); const rotulables=[]; for (const l of lugares) if (!l.sin && !/^Cubierta del /.test(l.n)) { const m=rotulables.find(q=>q.n===l.n && q.t===l.t && Math.hypot(q.c[0]-l.c[0],q.c[1]-l.c[1])<260); if (m) { if ((l.m||0)>(m.m||0)) { m.c=l.c; m.h=l.h; m.m=l.m; } } else rotulables.push({...l,pr:PR[l.t]??5,y:null}); }
    let tT=-1e9, tapados=[]; function rotula(now) {
      const d=camera.position.distanceTo(controls.target), on=conR && O.edificios && REAL.activo && d<5.5 && !sat.open; let k=0; if (on) { const tope=d<.35?34:d<1?28:d<2.4?18:10, maxP=d<.5?9:d<1.1?5:d<2.6?3:1.5, c=[]; for (const l of rotulables) { if (l.pr>maxP || !D.tipo.get(l.t).ver) continue; const x=l.c[0]/1000, z=l.c[1]/1000; if (l.y===null) l.y=Math.max(0,ground(x,z)); const y=l.y*exaggeration+l.h/1000+.004; v.set(x,y,z).project(camera); if (v.z>1||Math.abs(v.x)>1.02||Math.abs(v.y)>1) continue; const di=Math.hypot(camera.position.x-x,camera.position.y-y,camera.position.z-z); if (di>d*2.6+.3) continue; c.push([l.pr*1.2+di/d,l,(v.x+1)*innerWidth/2,(1-v.y)*innerHeight/2,x,y,z]); } c.sort((a,b)=>a[0]-b[0]); const puestos=[]; if (now-tT>600) { tT=now; tapados=['#mast','#weatherIcons','#tools .tool-buttons','#bottom','#fichaInfra','#realCarga',...[...document.querySelectorAll('.panel:not([hidden])')]].map(e=>typeof e==='string'?document.querySelector(e):e).filter(e=>e && !e.hidden).flatMap(e=>e.id==='bottom'?[...e.children]:[e]).map(e=>e.getBoundingClientRect()).filter(r=>r.width>4&&r.height>4); }
        for (const [,l,px,py,x,y,z] of c) { if (k>=tope) break; const w=Math.min(190,l.n.length*6.1+26), r={left:px-w/2,right:px+w/2,top:py-29,bottom:py-6}; if (r.top<4||tapados.some(q=>overlap(r,q,3))||puestos.some(q=>overlap(r,q,5))||terrainBlocks(x,y,z)) continue; puestos.push(r); let e=pool[k]; if (!e) { e=document.createElement('div'); e.className='i-rot'; e.append(document.createElement('i'),document.createElement('span')); capaR.append(e); pool.push(e); } if (e.l!==l) { e.l=l; e.lastChild.textContent=l.n; e.style.setProperty('--c',D.tipo.get(l.t).color); } e.hidden=false; e.style.transform='translate('+Math.round(px)+'px,'+Math.round(py-29)+'px) translateX(-50%)'; k++; } }
      for (;k<pool.length;k++) pool[k].hidden=true;
    }
    return {abre,pulsa,ir,lugares,modo,cuadro(now) { const u=REAL.M.uTipo, a=meta-u.value; if (Math.abs(a)>.002) u.value+=a*(reducedMotion.matches?1:.16); else u.value=meta; if (now-tR>90) { tR=now; rotula(now); } if (!ficha.hidden && (document.body.classList.contains('vuelo') || document.body.classList.contains('measuring'))) cierra(); if (cual && Math.abs((cual.ex||exaggeration)-exaggeration)>.01) marca(cual); if (cual) cual.ex=exaggeration; $('iAviso').hidden=REAL.activo; if (!REAL.activo && !$('iAviso').textContent) $('iAviso').textContent='La infraestructura 3D se ve con el entorno realista. Elige una calidad distinta de «Mapa de antes» en Entorno.'; }};
  })();
  // ================================================================ infraestructura que se inunda
  INUN=(()=>{
    const D=REAL.INF, I=atlas.inunda; if (!D || !I) { $('inunToggle').hidden=true; if (!$('inunPanel').hidden) openToolPanel('graphs'); return null; }
    // los elementos van en una sola lista: primero las edificaciones, después las demás obras y al final los tramos de vía
    const R=routeData, OB=D.ob, VT=REAL.vias.tramos, NB=D.n, NT=NB+OB.length, NV=VT.length, NA=NT+NV, VIV=1, CEL=10, MINV=5;
    const ent=v=>Math.round(v).toLocaleString('es-EC'), nf=(v,d=2)=>v.toLocaleString('es-EC',{minimumFractionDigits:d,maximumFractionDigits:d}), hondura=v=>v<.995 ? Math.round(v*100)+' cm' : nf(v)+' m', kms=v=>nf(v/1000,v>0&&v<950?2:1), largoT=v=>v<995 ? ent(v)+' m' : kms(v)+' km';
    // el cálculo se reparte entre cuadros: cede el paso cada pocos milisegundos y toma más tiempo si el dibujo va lento
    let racha=0, tope=14; async function respira() { const a=performance.now(); if (a-racha<tope) return; await new Promise(r=>setTimeout(r)); racha=performance.now(); tope=Math.min(300,Math.max(14,(racha-a)*1.2)); }
    const CLASES=[[.05,'5–15'],[.15,'15–30'],[.3,'30–60'],[.6,'60–120'],[1.2,'120–240'],[2.4,'más de 240']], EVENTO='e2026a', PARR=['Puerto Ayora','Bellavista','Santa Rosa','Baltra','Sin sector'], OFICIAL={total:690,ayora:340,bellavista:350,vias:600};
    // cómo se llama cada tipo: en los gráficos, en plural y en singular
    const TIPO={1:['Viviendas','viviendas','vivienda'],20:['Construcciones auxiliares','construcciones auxiliares','construcción auxiliar'],2:['Hoteles y hospedajes','edificaciones de hoteles y hospedajes','edificación de hotel u hospedaje'],3:['Comercios y oficinas','comercios, restaurantes y oficinas','comercio, restaurante u oficina'],10:['Mercados','edificaciones de mercados','edificación de mercado'],4:['Salud','edificaciones de salud','edificación de salud'],5:['Educación','edificaciones educativas','edificación educativa'],6:['Edificios públicos','edificios públicos','edificio público'],7:['Iglesias y templos','iglesias y templos','iglesia o templo'],8:['Policía, bomberos, Armada','edificaciones de Policía, bomberos y Armada','edificación de Policía, bomberos o Armada'],18:['Conservación y cultura','edificaciones de conservación y cultura','edificación de conservación o cultura'],9:['Coliseos y cubiertas','coliseos y cubiertas deportivas','coliseo o cubierta deportiva'],30:['Canchas','canchas','cancha'],31:['Estadios','estadios','estadio'],32:['Piscinas','piscinas','piscina'],37:['Malecones','malecones','malecón'],38:['Parques y plazas','parques y plazas','parque o plaza'],11:['Bodegas y talleres','bodegas, talleres e industrias','bodega, taller o industria'],12:['Agropecuarias','construcciones agropecuarias','construcción agropecuaria'],47:['Canteras y minas','canteras y minas','cantera o mina'],13:['Gasolineras','edificaciones de gasolineras','edificación de gasolinera'],14:['Instalaciones eléctricas','instalaciones eléctricas','instalación eléctrica'],34:['Paneles solares','grupos de paneles solares','grupo de paneles solares'],40:['Tanques de combustible','tanques de combustible','tanque de combustible'],44:['Aerogeneradores','aerogeneradores','aerogenerador'],33:['Tanques de agua','tanques de agua','tanque de agua'],15:['Agua potable y bombeo','edificaciones de agua potable y bombeo','edificación de agua potable o bombeo'],16:['Aguas residuales','obras de aguas residuales','obra de aguas residuales'],17:['Relleno y reciclaje','edificaciones y celdas de residuos','edificación o celda de residuos'],39:['Reservorios y lagunas','reservorios y lagunas','reservorio o laguna'],19:['Terminales y puertos','edificaciones de terminales y puertos','edificación de terminal o puerto'],35:['Helipuertos','helipuertos','helipuerto'],36:['Muelles','muelles','muelle'],46:['Pistas de aterrizaje','pistas de aterrizaje','pista de aterrizaje'],42:['Cementerios','cementerios','cementerio'],45:['Antenas y torres','antenas y torres','antena o torre']};
    const VIA=['Vía primaria','Vía secundaria','Vía terciaria','Calle residencial','Vía local','Vía de servicio','Camino rural o de tierra','Vía','Calle de convivencia'], VIAS=['vías primarias','vías secundarias','vías terciarias','calles residenciales','vías locales','vías de servicio','caminos rurales o de tierra','vías','calles de convivencia'], GRUPO=g=>g==='Producción y otros' ? 'Otros' : g, SUP=['asfalto','adoquín','hormigón','lastre','tierra','arena','madera','roca'], CANCHA=['','fútbol','básquet o uso múltiple','tenis','vóley','fútbol, césped sintético','otro uso','pista atlética'];
    const PRIO={15:0,4:1,5:2,8:3,14:4,13:4.5,16:5,6:6,19:7,36:7.5,35:7.6,46:7.7,17:8,40:8.5,7:9,18:10,10:11,31:12,9:13,37:14,38:15,42:16,39:17,47:18,44:19,45:20}; // equipamientos y servicios, en el orden en que importan durante una emergencia
    const forma=b=>b.k||b.t, ABIERTA=new Set([30,17,37,38,39,42,46,47]), abierta=k=>k>=NB && k<NT && ABIERTA.has(forma(OB[k-NB])), tipoDe=k=>k<NB ? D.t[k] : k<NT ? OB[k-NB].t : -1, tipoT=k=>k<NT ? D.tipo.get(tipoDe(k)).nombre : VIA[VT[k-NT].t];
    const nombre=k=>k<NB ? atlas.infra.nombres[D.nom[k]]||'' : k<NT ? OB[k-NB].n||'' : VT[k-NT].n||'';
    // identificación: id del GeoPackage en edificaciones y obras; en las vías, número de elemento en su shapefile
    const ID=new Uint16Array(decodeBytes(I.id).buffer), VID=new Uint16Array(decodeBytes(I.vid).buffer), VIN=new Uint16Array(decodeBytes(I.vin).buffer), CLAVE=I.clave.split('\n'), cod=k=>k<NB ? 'E'+ID[k] : k<NT ? 'O'+(k-NB+1) : 'V'+VID[k-NT];
    const SEC=new Uint8Array(NA); SEC.set(decodeBytes(I.sec)); const sector=k=>I.sectores[SEC[k]&127], aprox=k=>SEC[k]>127; // con 128 cuando el sector se tomó de la vivienda con clave más próxima
    const centro=new Float32Array(NA*2), planta=new Float32Array(NT), zona=new Uint8Array(NA).fill(255), largo=new Float32Array(NV); // zona: cuenca simulada que contiene al elemento
    VT.forEach(({p},r)=>{ let l=0; for (let i=2;i<p.length;i+=2) l+=Math.hypot(p[i]-p[i-2],p[i+1]-p[i-1]); largo[r]=l; });
    // las comparaciones van en milímetros enteros, para que «más de 5 cm» no dependa del último decimal
    const mas=(v,u)=>Math.round(v*1000)>Math.round(u*1000); let modo='max', umbral=.05, resalta=true, res=null, C=null, K=null, V=null, W=[], cintas=[], trozos=[], turno=0, todas=[], filas=[], comp=new Map(), compPar='', orden={c:'d',s:-1};

    // ---- qué se cuenta: todo, un grupo, un tipo o las vías; el filtro manda en el mapa, las cifras, los gráficos y la tabla
    let que='todo', enKm=false, conPisos=true; const cuenta=new Uint8Array(NA).fill(1);
    function filtra(v) { que=v; const [a,b]=v.split(':'), p=a==='t' ? k=>tipoDe(k)===+b : a==='g' ? k=>k<NT && D.tipo.get(tipoDe(k)).grupo===b : a==='e' ? k=>k<NB && D.t[k]!==VIV : a==='o' ? k=>k>=NB && k<NT : a==='v' ? k=>k>=NT && (b===undefined || VT[k-NT].t===+b) : ()=>true; enKm=a==='v'; for (let k=0;k<NA;k++) cuenta[k]=p(k) ? 1 : 0; conPisos=cuenta.indexOf(1)<NB; }
    const nombra=(n,v=que)=>{ const [a,b]=v.split(':'), s=n===1 ? 2 : 1; return a==='t' ? TIPO[b][s] : a==='g' ? (n===1?'elemento':'elementos')+' de '+(GRUPO(b)==='Otros'?'otros usos':b.toLowerCase()) : a==='e' ? n===1?'edificación que no es vivienda':'edificaciones que no son vivienda' : a==='o' ? n===1?'obra o instalación':'obras e instalaciones' : a==='v' ? b===undefined?'vías':VIAS[b] : n===1?'edificación u obra':'edificaciones y obras'; };
    const valor=v=>enKm ? largoT(v)+' de '+nombra(2) : ent(v)+' '+nombra(v), cifra=v=>enKm ? kms(v) : ent(v), mayus=t=>t[0].toUpperCase()+t.slice(1);

    // ---- cruce de la planta de cada elemento con las celdas de 10 m donde el modelo puede poner agua
    const doble=Q=>{ let s=0; for (let i=0,n=Q.length;i<n;i++) { const p=Q[i], q=Q[(i+1)%n]; s+=p[0]*q[1]-q[0]*p[1]; } return s; };
    const lado=(Q,k,v,s)=>{ const o=[]; for (let i=0,n=Q.length;i<n;i++) { const p=Q[i], q=Q[(i+1)%n], a=(p[k]-v)*s>=0, b=(q[k]-v)*s>=0; if (a) o.push(p); if (a!==b) { const f=(v-p[k])/(q[k]-p[k]), r=[v,v]; r[1-k]=p[1-k]+(q[1-k]-p[1-k])*f; o.push(r); } } return o; };
    const trozo=(P,a,b,c,d)=>{ let Q=lado(P,0,a,1); if (Q.length) Q=lado(Q,0,c,-1); if (Q.length) Q=lado(Q,1,b,1); if (Q.length) Q=lado(Q,1,d,-1); return Q; }, dentroDe=(P,a,b,c,d)=>{ const Q=trozo(P,a,b,c,d); return Q.length>2 ? Math.abs(doble(Q))/2 : 0; };
    const huellas=new Array(NT-NB); function huella(k) { // planta de cada elemento, en metros
      if (k<NB) return D.p[k]; const i=k-NB; if (huellas[i]) return huellas[i]; const b=OB[i], F=forma(b), r=F===44?2.4:F===45?1.9:b.r; let p;
      if (r) p=Array.from({length:24},(_,j)=>[b.c[0]+r*Math.cos(j*Math.PI/12),b.c[1]+r*Math.sin(j*Math.PI/12)]); else if (b.c) { const ca=Math.cos(b.a||0), sa=Math.sin(b.a||0); p=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[b.c[0]+u*b.w/2*ca-v*b.l/2*sa,b.c[1]+u*b.w/2*sa+v*b.l/2*ca]); } else p=Array.from({length:b.p.length/2},(_,j)=>[b.p[j*2],b.p[j*2+1]]);
      return huellas[i]=p;
    }
    // lo que el agua tiene que pasar para llegar al elemento: la base de tanques y paneles elevados y el tablero de los muelles
    const base=(k,x,z)=>{ if (k<NB) return 0; const b=OB[k-NB]; return forma(b)===36 ? Math.max(0,(b.h||1.8)-ground(x/1000,z/1000)*1000) : b.hb||0; };
    async function cruza() {
      const cajas=new Float32Array(NT*4), cerca=new Set(), T1=100, LEJOS=300;
      for (let k=0;k<NT;k++) { const P=huella(k), n=P.length, x0=P[0][0], z0=P[0][1]; let a=1e9,b=1e9,c=-1e9,d=-1e9,s=0,sx=0,sz=0; for (let i=0;i<n;i++) { const [x,z]=P[i], q=P[(i+1)%n], w=(x-x0)*(q[1]-z0)-(q[0]-x0)*(z-z0); a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); s+=w; sx+=w*(x+q[0]-2*x0); sz+=w*(z+q[1]-2*z0); }
        planta[k]=Math.abs(s)/2; centro[k*2]=s?x0+sx/s/3:x0; centro[k*2+1]=s?z0+sz/s/3:z0; cajas.set([a,b,c,d],k*4);
        for (let i=Math.floor((a-LEJOS)/T1);i<=Math.floor((c+LEJOS)/T1);i++) for (let j=Math.floor((b-LEJOS)/T1);j<=Math.floor((d+LEJOS)/T1);j++) cerca.add(i*100003+j); }
      for (const {p} of VT) for (let i=2;i<p.length;i+=2) { const x=p[i-2], z=p[i-1], dx=p[i]-x, dz=p[i+1]-z, n=Math.ceil(Math.hypot(dx,dz)/60)||1; for (let c=0;c<=n;c++) { const a=Math.floor((x+dx*c/n)/T1), b=Math.floor((z+dz*c/n)/T1); for (let u=-1;u<2;u++) for (let v=-1;v<2;v++) cerca.add((a+u)*100003+b+v); } }
      await respira();
      // de cada cuenca solo hace falta lo que queda a menos de 300 m de alguna construcción o de 100 m de una vía
      const A=[], B=[];
      for (const r of R) {
        const g=r.malla(), cel=g.cel, junto=(c,f)=>cerca.has(Math.floor((g.x0+(c+.5)*cel)/T1)*100003+Math.floor((g.z0+(f+.5)*cel)/T1)), l=[], m=[]; let c0=1e9,c1=-1,f0=1e9,f1=-1; const toma=(id,o,i)=>{ const f=Math.floor(id/g.W), c=id-f*g.W; if (!junto(c,f)) return; o.push(i); c0=Math.min(c0,c); c1=Math.max(c1,c); f0=Math.min(f0,f); f1=Math.max(f1,f); };
        for (let i=0;i<g.celda.length;i++) toma(g.celda[i],l,i); for (let i=0;i<g.charca.length;i++) toma(g.charca[i],m,i);
        if (!l.length && !m.length) { W.push(null); A.push(null); B.push(null); continue; }
        c0-=2; f0-=2; const w=c1-c0+3, h=f1-f0+3, px=id=>{ const f=Math.floor(id/g.W); return (f-f0)*w+id-f*g.W-c0; }, usa=new Map(), pa=new Int32Array(w*h).fill(-1), pb=new Int32Array(w*h).fill(-1);
        const o={r,g,w,h,x0:g.x0+c0*cel,z0:g.z0+f0*cel,cel,pl:Int32Array.from(l,i=>px(g.celda[i])),tl:Int32Array.from(l,i=>{ const q=g.tramo[i]; if (!usa.has(q)) usa.set(q,usa.size); return usa.get(q); }),fl:Float32Array.from(l,i=>g.fh[i]*.02),pc:Int32Array.from(m,i=>px(g.charca[i])),ql:Int32Array.from(m,i=>g.cual[i]),dl:Float32Array.from(m,i=>g.ph[i]*.05),mesh:null,falta:true};
        o.lista=[...usa.keys()]; o.pl.forEach((p,i)=>{ pa[p]=i; }); o.pc.forEach((p,i)=>{ pb[p]=i; }); W.push(o); A.push(pa); B.push(pb); await respira();
      }
      const cajaR=R.map(r=>{ let a=1e9,b=1e9,c=-1e9,d=-1e9; for (const q of r.rings) for (const [x,z] of q) { a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); } return [a,b,c,d]; }), ed=[], ini=[0], cj=[], ca=[], cb=[], cs=[], cz=[];
      for (let k=0;k<NT;k++) {
        const P=huella(k), a=cajas[k*4], b=cajas[k*4+1], c=cajas[k*4+2], d=cajas[k*4+3], x=centro[k*2], z=centro[k*2+1]; let hay=0;
        for (let j=0;j<R.length;j++) { const q=cajaR[j]; if (zona[k]===255 && x>=q[0] && x<=q[2] && z>=q[1] && z<=q[3]) { let s=false; for (const N of R[j].rings) for (let i=0,m=N.length-1;i<N.length;m=i++) { const [u,v]=N[i],[e,f]=N[m]; if ((v>z)!==(f>z) && x<(e-u)*(z-v)/(f-v)+u) s=!s; } if (s) zona[k]=j; }
          const o=W[j]; if (!o) continue; const c0=Math.max(0,Math.floor((a-o.x0)/o.cel)), c1=Math.min(o.w-1,Math.floor((c-o.x0)/o.cel)), f0=Math.max(0,Math.floor((b-o.z0)/o.cel)), f1=Math.min(o.h-1,Math.floor((d-o.z0)/o.cel));
          for (let f=f0;f<=f1;f++) for (let i=c0;i<=c1;i++) { const p=f*o.w+i, m=A[j][p], n=B[j][p]; if (m<0 && n<0) continue; const u=o.x0+i*o.cel, v=o.z0+f*o.cel, s=a>=u&&c<=u+o.cel&&b>=v&&d<=v+o.cel ? planta[k] : dentroDe(P,u,v,u+o.cel,v+o.cel); if (s<.01) continue; cj.push(j); ca.push(m); cb.push(n); cs.push(s); cz.push(base(k,u+o.cel/2,v+o.cel/2)); hay++; if (zona[k]===255) zona[k]=j; } }
        if (hay) { ed.push(k); ini.push(cj.length); } if (!(k&255)) await respira();
      }
      C={n:ed.length,ed:Uint16Array.from(ed),ini:Uint32Array.from(ini),j:Uint8Array.from(cj),a:Int32Array.from(ca),b:Int32Array.from(cb),s:Float32Array.from(cs),z:Float32Array.from(cz)}; C.de=new Int32Array(NT).fill(-1); C.ed.forEach((k,e)=>{ C.de[k]=e; });
      // vías y obras abiertas: celdas de 10 m que pisan, cada una con el agua de todas las cuencas que la cubren
      const G0=new Map(), kj=[], ka=[], kb=[], ki=[0], kx=[], kz=[], celda=(ix,iz)=>{ const id=ix*100003+iz; let q=G0.get(id); if (q!==undefined) return q; q=-1; for (let j=0;j<W.length;j++) { const o=W[j]; if (!o) continue; const c=ix-Math.round(o.x0/CEL), f=iz-Math.round(o.z0/CEL); if (c<0||f<0||c>=o.w||f>=o.h) continue; const m=A[j][f*o.w+c], n=B[j][f*o.w+c]; if (m<0 && n<0) continue; kj.push(j); ka.push(m); kb.push(n); q=0; } if (!q) { q=kx.length; kx.push(ix*CEL+CEL/2); kz.push(iz*CEL+CEL/2); ki.push(kj.length); } G0.set(id,q); return q; };
      const recorre=(p,f)=>{ for (let i=2;i<p.length;i+=2) { const x=p[i-2], z=p[i-1], dx=p[i]-x, dz=p[i+1]-z, l=Math.hypot(dx,dz), t=[0,1]; if (l<1e-6) continue; for (const [o,d] of [[x,dx],[z,dz]]) if (d) for (let v=Math.ceil(Math.min(o,o+d)/CEL)*CEL;v<=Math.max(o,o+d);v+=CEL) { const s=(v-o)/d; if (s>1e-9 && s<1-1e-9) t.push(s); } t.sort((a,b)=>a-b); for (let j=1;j<t.length;j++) { const a=t[j-1], b=t[j], m=(a+b)/2; if (b-a>1e-9) f(celda(Math.floor((x+dx*m)/CEL),Math.floor((z+dz*m)/CEL)),(b-a)*l,i/2,a,b); } } };
      const vd=[], vi=[0], vc=[], vl=[]; for (let r=0;r<NV;r++) {
        const {p,q}=VT[r], m=new Map(); recorre(p,(c,l)=>{ if (c>=0) m.set(c,(m.get(c)||0)+l); }); if (m.size) { for (const [c,l] of m) { vc.push(c); vl.push(l); } vd.push(r); vi.push(vc.length); }
        if (q && q.length>3) { const n=q.length/2, N=[]; for (let i=0;i<n;i++) { let x=0, z=0; for (const [a,b] of [[i-1,i],[i,i+1]]) if (a>=0 && b<n) { const l=Math.hypot(q[b*2]-q[a*2],q[b*2+1]-q[a*2+1])||1; x-=(q[b*2+1]-q[a*2+1])/l; z+=(q[b*2]-q[a*2])/l; } const l=Math.hypot(x,z)||1, u=i&&i<n-1?Math.min(1.8,2/l):1; N.push([x/l*u,z/l*u]); }
          recorre(q,(c,_,i,a,b)=>{ if (c<0) return; const x=q[i*2-2], z=q[i*2-1], dx=q[i*2]-x, dz=q[i*2+1]-z, [u,v]=N[i-1], [e,f]=N[i]; cintas.push([x+dx*a,z+dz*a,u+(e-u)*a,v+(f-v)*a,x+dx*b,z+dz*b,u+(e-u)*b,v+(f-v)*b,c,r]); }); }
        const h=largo[r]/2; let s=0; for (let i=2;i<p.length;i+=2) { const l=Math.hypot(p[i]-p[i-2],p[i+1]-p[i-1]); if (s+l>=h || i===p.length-2) { const f=l?Math.min(1,(h-s)/l):0; centro[(NT+r)*2]=p[i-2]+(p[i]-p[i-2])*f; centro[(NT+r)*2+1]=p[i-1]+(p[i+1]-p[i-1])*f; break; } s+=l; }
        if (!(r&31)) await respira();
      }
      for (let k=NB;k<NT;k++) if (abierta(k)) { const P=huella(k), [a,b,c,d]=cajas.subarray(k*4,k*4+4); for (let i=Math.floor(a/CEL);i<=Math.floor(c/CEL);i++) for (let j=Math.floor(b/CEL);j<=Math.floor(d/CEL);j++) { const q=celda(i,j); if (q<0) continue; const Q=trozo(P,i*CEL,j*CEL,i*CEL+CEL,j*CEL+CEL); if (Q.length>2 && Math.abs(doble(Q))>.02) trozos.push([k,q,Q]); } await respira(); }
      // sector de cada celda y de cada obra: el de la vivienda con clave catastral más próxima, a no más de 1 km
      const con=[]; for (let k=0;k<NB;k++) if (D.t[k]===VIV && CLAVE[k].length>=13) con.push(k); const sx=Float32Array.from(con,k=>centro[k*2]), sz=Float32Array.from(con,k=>centro[k*2+1]), nS=I.sectores.length, junto=(x,z)=>{ let m=1e6, q=-1; for (let i=0;i<con.length;i++) { const a=sx[i]-x, b=sz[i]-z, d=a*a+b*b; if (d<=m) { m=d; q=i; } } return (q>=0 ? SEC[con[q]]&127 : z<-14000 ? nS-2 : nS-1)|128; };
      K={n:kx.length,ini:Uint32Array.from(ki),j:Uint8Array.from(kj),a:Int32Array.from(ka),b:Int32Array.from(kb),x:Float32Array.from(kx),z:Float32Array.from(kz),sec:new Uint8Array(kx.length)}; for (let c=0;c<K.n;c++) { K.sec[c]=junto(kx[c],kz[c]); if (!(c&63)) await respira(); } for (let k=NB;k<NT;k++) { SEC[k]=junto(centro[k*2],centro[k*2+1]); if (!(k&63)) await respira(); }
      V={n:vd.length,ed:Uint16Array.from(vd),ini:Uint32Array.from(vi),c:Uint32Array.from(vc),l:Float32Array.from(vl),de:new Int32Array(NV).fill(-1)}; V.ed.forEach((r,e)=>{ V.de[r]=e; }); for (let r=0;r<NV;r++) if (VIN[r]>0) zona[NT+r]=254; // en las vías la cuenca sale del sitio con más agua
      haceCeldas();
    }

    // ---- las doce cuencas con una misma lluvia: nivel sobre la orilla de cada tramo y lo que le falta a cada charca, por intervalo
    async function simula(d,humedad,ints,sigue) {
      const n=d.n, sub=n<=1300?4:1, G=ints.length, grupo=new Int32Array(n).fill(-1), P=porPunto(d), S={G,E:[],F:[],nl:[],nc:[]};
      ints.forEach((f,g)=>{ if (f.ok!==false) for (let h=Math.max(0,f.i0);h<=Math.min(n-1,f.i1);h++) grupo[h]=g; });
      for (const o of W) {
        if (!o) { S.E.push(null); S.F.push(null); S.nl.push(0); S.nc.push(0); continue; }
        const {r,g,lista}=o, nl=lista.length, nc=g.nc, s=r.simular(r.lluvia(P),{par,humedad,sub,grupo,grupos:G,lista}), E=new Float32Array(G*nl), F=new Float32Array(G*nc).fill(Infinity);
        for (let k=0;k<E.length;k++) if (s.max[k]>0) E[k]=r.nivel(lista[k%nl],s.max[k],par).e;
        const suma=s.franjas.map(f=>{ const a=new Float32Array(n+1); if (f) for (let h=0;h<n;h++) { let q=0; for (let k=0;k<sub;k++) q+=f.q[h*sub+k]; a[h+1]=a[h]+q; } return a; });
        if (nc) ints.forEach((f,i)=>{ if (f.ok!==false) F.set(r.charcas(suma.map(a=>a[f.i1+1]-a[Math.max(0,f.i1-47)])),i*nc); }); // escorrentía de las últimas 48 horas, como en el mapa
        S.E.push(E); S.F.push(F); S.nl.push(nl); S.nc.push(nc);
        await respira(); if (!sigue()) return null;
      }
      return S;
    }
    const enCelda=(S,c,g)=>{ const j=C.j[c], o=W[j], a=C.a[c], b=C.b[c]; let r=-9, q=-9; if (a>=0) r=S.E[j][g*S.nl[j]+o.tl[a]]-o.fl[a]; if (b>=0) q=o.dl[b]-S.F[j][g*S.nc[j]+o.ql[b]]; return [r-C.z[c],q-C.z[c]]; };
    // profundidad de una edificación o de una obra: la que alcanza o supera el agua en al menos 1 m² de su planta
    function calados(S) {
      const n=C.n, G=S.G, M=new Float32Array(G*n), max=new Float32Array(n), pico=new Uint16Array(n), charca=new Uint8Array(n);
      for (let e=0;e<n;e++) for (let g=0,a=C.ini[e],b=C.ini[e+1];g<G;g++) {
        let tope=1e9, junta=0; for (;;) { let m=0, s=0, q=0; for (let c=a;c<b;c++) { const j=C.j[c], o=W[j], i=C.a[c], k=C.b[c], z=C.z[c]; let d=i>=0 ? S.E[j][g*S.nl[j]+o.tl[i]]-o.fl[i]-z : 0, p=0; if (k>=0) { const h=o.dl[k]-S.F[j][g*S.nc[j]+o.ql[k]]-z; if (h>d) { d=h; p=1; } } if (d<tope) { if (d>m) { m=d; s=C.s[c]; q=p; } else if (d===m && d>0) s+=C.s[c]; } }
          if (m<=0) break; junta+=s; if (junta>=1) { M[g*n+e]=m; if (m>max[e]) { max[e]=m; pico[e]=g; charca[e]=q; } break; } tope=m; }
      }
      return {M,max,pico,charca};
    }
    // profundidad en cada celda que pisan las vías y las obras abiertas
    const deCuenca=(S,i,g)=>{ const j=K.j[i], o=W[j], a=K.a[i], b=K.b[i]; return [a>=0 ? S.E[j][g*S.nl[j]+o.tl[a]]-o.fl[a] : 0, b>=0 ? o.dl[b]-S.F[j][g*S.nc[j]+o.ql[b]] : 0]; };
    function celdas(S) {
      const n=K.n, G=S.G, M=new Float32Array(G*n), max=new Float32Array(n), pico=new Uint16Array(n), charca=new Uint8Array(n);
      for (let c=0;c<n;c++) for (let g=0;g<G;g++) { let m=0, p=0; for (let i=K.ini[c];i<K.ini[c+1];i++) { const [d,h]=deCuenca(S,i,g); if (d>m) { m=d; p=0; } if (h>m) { m=h; p=1; } } if (m>0) { M[g*n+c]=m; if (m>max[c]) { max[c]=m; pico[c]=g; charca[c]=p; } } }
      return {M,max,pico,charca};
    }
    // vías: metros de eje con más agua que un mínimo, y profundidad que alcanza el agua en al menos 5 m
    const moja=(e,X,u=umbral,o=0)=>{ let s=0; for (let i=V.ini[e];i<V.ini[e+1];i++) if (mas(X[o+V.c[i]],u)) s+=V.l[i]; return s; };
    const hondas=X=>Float32Array.from({length:V.n},(_,e)=>{ const L=[]; for (let i=V.ini[e];i<V.ini[e+1];i++) { const d=X[V.c[i]]; if (d>0) L.push([d,V.l[i]]); } L.sort((a,b)=>b[0]-a[0]); let s=0; for (const [d,l] of L) { s+=l; if (s>=MINV-1e-4) return d; } return 0; });

    // ---- resultado de la lluvia que está puesta en el mapa
    const firma=()=>weatherSeries.length && datosClima ? [loadedWeatherQuery,weatherSeries.length,JSON.stringify(par),humedadElegida ?? datosClima.humedad ?? humedadSMAP?.w ?? .4].join('|') : '';
    let hecha='', datosHechos=null, espera=0, ocupado=false;
    function serie() { clearTimeout(espera); espera=setTimeout(calcula,30); }
    async function calcula() {
      const f=firma(); if (f===hecha && datosHechos===datosClima) { $('nCuerpo').classList.remove('pasado'); return; } const mio=++turno, sigue=()=>mio===turno; ocupado=true; $('nCuerpo').classList.add('pasado');
      if (!V) { if (!cruzando) cruzando=cruza(); await cruzando; if (!sigue()) return; }
      if (!f) { res=null; hecha=''; datosHechos=null; ocupado=false; todo(); return; }
      const d=datosClima, ints=weatherSeries.map(q=>({i0:q.i0,i1:q.i1,ok:Boolean(q.points)})), S=await simula(d,humedadElegida ?? d.humedad ?? humedadSMAP?.w ?? .4,ints,sigue); if (!S || !sigue()) return;
      const X=celdas(S); res={S,...calados(S),X,hv:hondas(X.max),G:S.G,ints}; hecha=f; datosHechos=d; ocupado=false; todo(); compara(sigue);
    }
    let cruzando=null;
    // la misma cuenta con las seis tormentas de diseño y las lluvias reales, para comparar y saber desde cuál se inunda cada elemento
    const LLUVIAS=[...PERIODOS.map(p=>'T'+p),...eventos.map(e=>e.id)];
    async function compara(sigue) {
      const f=JSON.stringify([par,humedadElegida]); if (f!==compPar) { comp=new Map(); compPar=f; }
      for (const id of LLUVIAS) { if (comp.has(id)) continue; await respira(); if (!sigue() || compPar!==f) return; const e=escenario(id), d=e.datos, ints=[]; for (let h=e.desde;h<d.n;h++) ints.push({i0:h,i1:h}); const S=await simula(d,humedadElegida ?? e.humedad ?? .4,ints,sigue); if (!S || compPar!==f) return; const max=calados(S).max; await respira(); const kx=celdas(S).max; comp.set(id,{max,kx,hv:hondas(kx),nombre:e.nombre}); }
      arma(); cifras(); graficos(); lista(); contraste();
    }

    // ---- de la profundidad a la cuenta: elementos con más agua que el mínimo elegido
    let nEv=0, nFu=0, mEv=0, mFu=0; const T1=()=>PERIODOS.map(p=>[p,comp.get('T'+p)]);
    function arma() {
      nEv=nFu=mEv=mFu=0; for (let k=0;k<NT;k++) if (cuenta[k]) { if (zona[k]===255) nFu++; else nEv++; } for (let r=0;r<NV;r++) if (cuenta[NT+r]) { const m=Math.min(VIN[r],largo[r]); mEv+=m; mFu+=largo[r]-m; }
      todas=[]; filas=[]; if (!res) return; const n=C.n, L=T1(), listo=L.every(q=>q[1]);
      for (let e=0;e<n;e++) { const d=res.max[e]; if (!mas(d,umbral)) continue; const k=C.ed[e];
        let a=-1, h=0, m=0; for (let g=0;g<res.G;g++) if (mas(res.M[g*n+e],umbral)) { if (a<0) a=g; h+=res.ints[g].i1-res.ints[g].i0+1; } for (let c=C.ini[e];c<C.ini[e+1];c++) if (mas(Math.max(...enCelda(res.S,c,res.pico[e])),umbral)) m+=C.s[c]; m=Math.min(m,planta[k]);
        todas.push({k,e,d,ini:a,pico:res.pico[e],h,q:res.charca[e],x:m,m:planta[k]?m/planta[k]:0,T:listo ? L.find(q=>mas(q[1].max[e],umbral))?.[0] ?? 999 : 0}); }
      const X=res.X, nk=K.n; for (let e=0;e<V.n;e++) { const d=res.hv[e]; if (!mas(d,umbral)) continue; const r=V.ed[e], k=NT+r, a0=V.ini[e], b0=V.ini[e+1];
        let a=-1, h=0, c=V.c[a0]; for (let i=a0;i<b0;i++) if (X.max[V.c[i]]>X.max[c]) c=V.c[i]; for (let g=0;g<res.G;g++) { let hay=false; for (let i=a0;i<b0 && !hay;i++) hay=mas(X.M[g*nk+V.c[i]],umbral); if (hay) { if (a<0) a=g; h+=res.ints[g].i1-res.ints[g].i0+1; } }
        const g=X.pico[c]; let m=-1; for (let i=K.ini[c];i<K.ini[c+1];i++) { const v=Math.max(...deCuenca(res.S,i,g)); if (v>m) { m=v; zona[k]=K.j[i]; } } SEC[k]=K.sec[c]; const x=moja(e,X.max);
        todas.push({k,e,d,ini:a,pico:g,h,q:X.charca[c],x,m:Math.min(1,x/largo[r]),c,T:listo ? L.find(q=>mas(q[1].hv[e],umbral))?.[0] ?? 999 : 0}); }
      filas=todas.filter(f=>cuenta[f.k]);
    }
    // cuántos elementos y cuántos metros de vía se inundan dentro de lo que se está contando
    const suma=(max,hv,kx,p)=>{ let n=0, m=0; for (let e=0;e<C.n;e++) { const k=C.ed[e]; if (cuenta[k] && mas(max[e],umbral) && (!p||p(k))) n++; } for (let e=0;e<V.n;e++) if (cuenta[NT+V.ed[e]] && mas(hv[e],umbral)) m+=moja(e,kx); return {n,m,v:enKm?m:n}; };
    const deLluvia=id=>{ const c=comp.get(id); return c ? suma(c.max,c.hv,c.kx) : null; };
    const deHora=g=>{ let n=0, m=0; for (let e=0,o=g*C.n;e<C.n;e++) if (cuenta[C.ed[e]] && mas(res.M[o+e],umbral)) n++; for (let e=0;e<V.n;e++) if (cuenta[NT+V.ed[e]] && mas(res.hv[e],umbral)) m+=moja(e,res.X.M,umbral,g*K.n); return {n,m,v:enKm?m:n}; };
    const mediana=v=>{ if (!v.length) return 0; const a=[...v].sort((x,y)=>x-y), m=a.length>>1; return a.length%2 ? a[m] : (a[m-1]+a[m])/2; };
    const sobre=u=>{ let m=0; for (const f of filas) if (f.k>=NT) m+=moja(f.e,res.X.max,Math.max(u,umbral)); return m; };
    const cuando=g=>{ const f=weatherSeries[g]; if (!f) return '–'; if (f.hora!==undefined) return 'Hora '+(f.hora+1); return f.stamp===f.until ? relojito.format(f.stamp*1000).replace(',','') : shortWeatherDate.format(f.stamp*1000); }, relojito=new Intl.DateTimeFormat('es-EC',{timeZone:'Pacific/Galapagos',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const corto=t=>t.split(' · ')[0], nombreLluvia=()=>selectorLluvia.value==='vivo' ? 'los datos en vivo' : selectorLluvia.value[0]==='T' ? 'la tormenta de '+selectorLluvia.value.slice(1)+' años' : 'la lluvia del '+corto($('gEscenario').selectedOptions[0]?.textContent||'');

    // ---- colores del mapa. Por elemento, el rojo es del aspecto (0 fuera de lo que se cuenta, 1 sin agua, 2 con agua, 3 sin evaluar) y el verde lo que de verdad pasa; en las obras abiertas y las vías el aspecto queda en 1 y se pinta solo lo mojado
    const FE=Math.ceil(NA/256), est=new Uint8Array(256*FE*4), texE=new T.DataTexture(est,256,FE,T.RGBAFormat,T.UnsignedByteType), uCel={value:null}; let esc=null; REAL.M.uInu.value=texE; for (let k=0;k<NT;k++) est[k*4]=1; texE.needsUpdate=true;
    function haceCeldas() { const f=Math.max(1,Math.ceil(K.n/256)); esc=new Uint8Array(256*f*4); uCel.value=new T.DataTexture(esc,256,f,T.RGBAFormat,T.UnsignedByteType); uCel.value.needsUpdate=true; }
    function colorea() {
      for (let k=0;k<NA;k++) est[k*4]=est[k*4+1]=cuenta[k] ? C && zona[k]===255 ? 3 : 1 : 0; if (esc) esc.fill(0);
      if (res) { const n=C.n, o=modo==='hora' ? weatherIndex : -1, v=o<0 ? res.max : res.M.subarray(o*n,o*n+n), x=o<0 ? res.X.max : res.X.M.subarray(o*K.n,(o+1)*K.n); for (let e=0;e<n;e++) if (mas(v[e],umbral)) { const k=C.ed[e]; if (cuenta[k]) { est[k*4+1]=2; if (!abierta(k)) est[k*4]=2; } } for (let e=0;e<V.n;e++) if (cuenta[NT+V.ed[e]] && mas(res.hv[e],umbral)) est[(NT+V.ed[e])*4+1]=2; for (let c=0;c<K.n;c++) if (mas(x[c],umbral)) esc[c*4]=255; }
      texE.needsUpdate=true; if (uCel.value) uCel.value.needsUpdate=true;
    }
    // de lejos, un punto rojo por elemento; con el mapa plano, la planta de cada uno
    const VERT='attribute float aI; uniform sampler2D uInu; uniform float uEx,uTam; flat varying vec3 vC; void main(){ int b=int(aI+.5); vec2 t=floor(texelFetch(uInu,ivec2(b&255,b>>8),0).rg*255.+.5); float s=t.r; vC=s>2.5?vec3(.21,.25,.30):s>1.5?vec3(.90,.11,.08):s>.5?vec3(.80,.81,.79):vec3(.50,.52,.53); vec4 q=modelViewMatrix*vec4(position.x,position.y*uEx,position.z,1.); vec4 c=projectionMatrix*q; float pull=min(length(q.xyz)*.004,-q.z*.3); vec4 d=projectionMatrix*vec4(q.xy,q.z+pull,1.); c.z=d.z/d.w*c.w; gl_Position=c;\n#ifdef PUNTO\nvC=vec3(.90,.11,.08); if(t.g<1.5||t.g>2.5) gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=uTam;\n#endif\n}', uEx={value:1}, uTam={value:5}, uAl={value:0}, uPx={value:.001};
    let puntos=null, plantas=null, panos=null, losas=null, lejanas=null; const capa=(o,r)=>{ o.renderOrder=r; o.frustumCulled=false; o.visible=false; scene.add(o); return o; }, mate=(f,x)=>new T.ShaderMaterial({uniforms:{uInu:{value:texE},uCel,uEx,uTam,uAl,uPx},vertexShader:VERT,fragmentShader:'flat varying vec3 vC; uniform float uAl; void main(){ '+f+' }',transparent:true,depthWrite:false,side:T.DoubleSide,...x}), pieza=(o,x)=>{ const g=new T.BufferGeometry(); for (const [n,[d,k]] of Object.entries(o)) g.setAttribute(n,new T.Float32BufferAttribute(d,k)); if (x) g.setIndex(x); return g; };
    function hacePuntos() { const P=[], A=[]; for (let k=0;k<NT;k++) { const x=centro[k*2]/1000, z=centro[k*2+1]/1000; P.push(x,Math.max(0,ground(x,z))+.006,z); A.push(k); } puntos=capa(new T.Points(pieza({position:[P,3],aI:[A,1]}),mate('float r=length(gl_PointCoord-.5); if(r>.5) discard; gl_FragColor=vec4(mix(vC,vec3(1.),smoothstep(.39,.47,r)*.6),uAl);',{defines:{PUNTO:1}})),62); }
    const corta=p=>T.ShapeUtils.triangulateShape(p.map(q=>new T.Vector2(q[0],q[1])),[]);
    function hacePlantas() { const P=[], A=[], X=[]; for (let k=0;k<NT;k++) { const p=huella(k), v=P.length/3; for (const [x,z] of p) { P.push(x/1000,Math.max(0,ground(x/1000,z/1000))+.0012,z/1000); A.push(k); } for (const t of corta(p)) X.push(v+t[0],v+t[1],v+t[2]); } plantas=capa(new T.Mesh(pieza({position:[P,3],aI:[A,1]},X),mate('gl_FragColor=vec4(vC,.94);')),5.6); }
    // paños rojos: el pedazo de vía o de obra abierta que cae en cada celda de 10 m; solo se dibujan los que tienen agua
    function hacePanos() {
      const MIN=[2,1.8,1.7,1.35,1.35,1.2,1.35,1,1.2], suelo=(x,z)=>Math.max(0,ground(x/1000,z/1000)), junta=()=>({P:[],N:[],A:[],E:[],X:[]}), S0=junta(), L0=junta();
      for (const [x0,z0,u0,v0,x1,z1,u1,v1,c,r] of cintas) { const {P,N,A,E,X}=S0, v=P.length/3, h=VT[r].a/2+.7, t=VT[r].t; for (const [x,z,u,w] of [[x0,z0,u0,v0],[x1,z1,u1,v1]]) for (const s of [1,-1]) { P.push(x/1000,suelo(x,z),z/1000); N.push(u*s,w*s); A.push(h,-1,c,MIN[t]||1.2); E.push(NT+r); } X.push(v,v+1,v+2,v+2,v+1,v+3); }
      for (const [k,c,Q] of trozos) { const b=OB[k-NB], F=forma(b), losa=F===30||F===35, {P,N,A,E,X}=losa?L0:S0, v=P.length/3; let y=0, H=-1; if (losa) { const p=huella(k); y=Math.max(suelo(b.c[0],b.c[1]),...p.map(q=>suelo(q[0],q[1]))); H=(b.s===7?.06:.10)+(b.hb||0)+.03; } for (const [x,z] of Q) { P.push(x/1000,H<0?suelo(x,z):y,z/1000); N.push(0,0); A.push(0,H,c,0); E.push(k); } for (const t of corta(Q)) X.push(v+t[0],v+t[1],v+t[2]); }
      // las canchas son losas: su paño se dibuja después de la losa; los demás, antes de lo construido
      const tela=(g,o,al,gr)=>capa(new T.Mesh(g,mate('',{vertexShader:'attribute vec2 aN; attribute vec4 aA; attribute float aB; uniform sampler2D uInu,uCel; uniform float uEx,uPx; void main(){ int c=int(aA.z+.5),b=int(aB+.5); float s=floor(texelFetch(uInu,ivec2(b&255,b>>8),0).g*255.+.5); bool on=texelFetch(uCel,ivec2(c&255,c>>8),0).r>.5&&s>1.5&&s<2.5; vec3 p=position; if(aA.x>0.) p.xz+=aN*max(aA.x,length((modelViewMatrix*vec4(p.x,p.y*uEx,p.z,1.)).xyz)*uPx*1000.*aA.w*'+gr+')*.001; vec4 q=modelViewMatrix*vec4(p.x,p.y*uEx+.0014,p.z,1.),d=projectionMatrix*q; float pull=min(length(q.xyz)*.005,-q.z*.3); vec4 e=projectionMatrix*vec4(q.xy,q.z+pull,1.); d.z=e.z/e.w*d.w; gl_Position=on?d:vec4(2.,2.,2.,1.); }',fragmentShader:'uniform float uAl; void main(){ gl_FragColor=vec4(.90,.11,.08,'+al+'); }'})),o);
      [panos,losas]=[S0,L0].map((o,i)=>{ const m=tela(pieza({position:[o.P,3],aN:[o.N,2],aA:[o.A,4],aB:[o.E,1]},o.X),5.9,'.92','1.'); REAL.adoptaPano(m,uCel,i?-1.8:-4.4); return m; });
      lejanas=tela(panos.geometry,61,'uAl','1.5'); // de lejos, sobre las nubes y la bruma, como los puntos
    }

    // ---- agua de las demás cuencas junto a las construcciones (la elegida la dibuja el propio mapa)
    function haceAgua(o) {
      const n=o.w*o.h*4, mapa=new T.DataTexture(new Uint8Array(n),o.w,o.h,T.RGBAFormat,T.UnsignedByteType), hondo=new T.DataTexture(new Uint8Array(n),o.w,o.h,T.RGBAFormat,T.UnsignedByteType); for (const t of [mapa,hondo]) { t.minFilter=t.magFilter=T.LinearFilter; t.generateMipmaps=false; }
      o.mesh=manto(o.x0,o.z0,o.x0+o.w*o.cel,o.z0+o.h*o.cel,mapa,.0026,{alphaTest:.02}); o.mesh.renderOrder=4.8; o.mapa=mapa; o.hondo=hondo; hydroGroup.add(o.mesh); REAL.adoptaMas(o.mesh,hondo);
    }
    function pintaAgua(o,j) { // color y profundidad de cada celda, con la misma paleta del mapa
      const a=o.mapa.image.data, b=o.hondo.image.data, {S,G}=res, nl=S.nl[j], nc=S.nc[j], E=S.E[j], F=S.F[j], e=new Float32Array(nl), f=new Float32Array(nc).fill(Infinity), g0=modo==='hora'?weatherIndex:0, g1=modo==='hora'?weatherIndex+1:G; a.fill(0); b.fill(0); o.hay=false;
      for (let g=g0;g<g1;g++) { for (let i=0;i<nl;i++) e[i]=Math.max(e[i],E[g*nl+i]); for (let i=0;i<nc;i++) f[i]=Math.min(f[i],F[g*nc+i]); }
      const pon=(p,d,c,ch)=>{ const q=p*4, m=((o.h-1-Math.floor(p/o.w))*o.w+p%o.w)*4; a[m]=c[0]; a[m+1]=c[1]; a[m+2]=c[2]; a[m+3]=c[3]; b[q]=Math.round(255*Math.sqrt(Math.min(1,d/3))); b[q+1]=ch; o.hay=true; };
      for (let i=0;i<o.pc.length;i++) { const d=o.dl[i]-f[o.ql[i]]; if (d>.05) pon(o.pc[i],d,[...COLOR_CHARCA,Math.round(255*Math.min(.85,.45+.4*d))],255); }
      for (let i=0;i<o.pl.length;i++) { const d=e[o.tl[i]]-o.fl[i]; if (d>.05) pon(o.pl[i],d,paletaAgua[Math.min(255,Math.floor(d/.012))],0); } o.mapa.needsUpdate=o.hondo.needsUpdate=true; o.falta=false;
    }
    // la cuenca elegida también muestra el máximo de la lluvia cuando se pide así; sus indicadores siguen siendo los de la hora
    let env={}; function envolvente() {
      if (modo!=='max' || !modelo || !weatherSeries.length) return null; if (env.de===modelo) return env; const n=route.n, e=new Float32Array(n); let falta=null;
      for (let i=0;i<n;i++) { let q=0; for (const f of weatherSeries) if (f.q && f.q[i]>q) q=f.q[i]; e[i]=route.nivel(i,q,par).e; } for (const f of weatherSeries) if (f.q && f.charcas) { const x=route.charcas(f.charcas); if (falta) for (let i=0;i<x.length;i++) falta[i]=Math.min(falta[i],x[i]); else falta=x; }
      return env={de:modelo,e,falta};
    }

    // ---- panel
    const g=(t,a,x)=>{ const e=document.createElementNS('http://www.w3.org/2000/svg',t); for (const k in a) e.setAttribute(k,a[k]); if (x!==undefined) e.textContent=x; return e; }, tip=$('nTip');
    function dice(ev,v,...t) { const r=$('nFiguras').getBoundingClientRect(), b=document.createElement('b'); b.textContent=v; tip.replaceChildren(b,...t.filter(Boolean).flatMap((s,i)=>i?[document.createElement('br'),s]:[s])); tip.hidden=false; const q=ev.clientX ? ev : (e=>({clientX:e.left+e.width/2,clientY:e.top}))(ev.target.getBoundingClientRect()); tip.style.left=Math.max(0,Math.min(r.width-tip.offsetWidth,q.clientX-r.left-tip.offsetWidth/2))+'px'; tip.style.top=q.clientY-r.top-tip.offsetHeight-12+'px'; }
    const calla=()=>{ tip.hidden=true; }; $('nFiguras').addEventListener('pointerleave',calla);
    function marca(x,on,hace,info) { const G=g('g',{class:'marca'+(on?' on':'')+(on===2?' sel':''),tabindex:0,role:hace?'button':'img','aria-label':info.filter(Boolean).join('. ')}); G.append(...x); G.addEventListener('pointermove',e=>dice(e,...info)); G.addEventListener('pointerleave',calla); G.addEventListener('focus',e=>{ if (G.matches(':focus-visible')) dice(e,...info); }); G.addEventListener('blur',calla); if (hace) { G.addEventListener('click',hace); G.addEventListener('keydown',e=>{ if (e.key==='Enter'||e.key===' ') { e.preventDefault(); e.stopPropagation(); hace(); } }); } return G; }
    function columnas(id,L) { const s=$(id), A=s.clientWidth||372, H=126, y0=H-20, y1=19, b=A/L.length, w=Math.min(24,b*.56), m=Math.max(1e-6,...L.map(d=>d.v||0)); s.style.height=H+'px'; s.setAttribute('viewBox','0 0 '+A+' '+H); s.replaceChildren(g('line',{class:'eje',x1:0,x2:A,y1:y0+.5,y2:y0+.5}),...L.map((d,i)=>{ const x=(i+.5)*b, h=d.v?Math.max(2,(y0-y1)*d.v/m):0, r=Math.min(4,h), y=y0-h; return marca([g('rect',{class:'toca',x:i*b+1,y:2,width:b-2,height:H-4,rx:4}),g('path',{d:h?`M${x-w/2} ${y0}V${y+r}q0 ${-r} ${r} ${-r}h${w-2*r}q${r} 0 ${r} ${r}V${y0}z`:''}),g('text',{class:'v',x,y:y-5,'text-anchor':'middle'},d.v===null?'…':cifra(d.v)),g('text',{class:'e',x,y:H-5,'text-anchor':'middle'},d.t)],d.on,d.hace,d.info); })); }
    function renglones(id,L,X,cif=cifra,F=44) { const s=$(id), A=s.clientWidth||372, a=23, H=L.length*a+2, m=Math.max(1e-6,...L.map(d=>d.v||0)); s.style.height=H+'px'; s.setAttribute('viewBox','0 0 '+A+' '+H); s.replaceChildren(g('line',{class:'eje',x1:X+.5,x2:X+.5,y1:0,y2:H-2}),...L.map((d,i)=>{ const y=i*a+4, h=14, w=d.v?Math.max(2,(A-X-F)*d.v/m):0, r=Math.min(4,w); return marca([g('rect',{class:'toca',x:0,y:i*a,width:A,height:a-1,rx:4}),g('path',{d:w?`M${X+1} ${y}h${w-r}q${r} 0 ${r} ${r}v${h-2*r}q0 ${r} ${-r} ${r}h${r-w}z`:''}),g('text',{class:'e',x:X-8,y:y+11,'text-anchor':'end'},d.t),g('text',{class:'v',x:X+w+8,y:y+11},d.v===null?'…':cif(d.v))],d.on,d.hace,d.info); })); }
    // parte de lo evaluado que se inunda: el riel es el total y a la derecha van las dos cifras
    function partes(id,L,X,F) { const s=$(id), A=s.clientWidth||372, a=22, H=L.length*a+2, T0=A-X-F; s.style.height=H+'px'; s.setAttribute('viewBox','0 0 '+A+' '+H); s.replaceChildren(...L.map((d,i)=>{ const y=i*a+6, w=d.de?Math.max(d.v?2.5:0,T0*Math.min(1,d.v/d.de)):0; return marca([g('rect',{class:'toca',x:0,y:i*a,width:A,height:a-1,rx:4}),g('rect',{class:'riel',x:X,y,width:T0,height:10,rx:3}),g('path',{d:w?`M${X+Math.min(3,w/2)} ${y}h${w-2*Math.min(3,w/2)}a${Math.min(3,w/2)} ${Math.min(3,w/2)} 0 0 1 ${Math.min(3,w/2)} ${Math.min(3,w/2)}v${10-2*Math.min(3,w/2)}a${Math.min(3,w/2)} ${Math.min(3,w/2)} 0 0 1 ${-Math.min(3,w/2)} ${Math.min(3,w/2)}h${2*Math.min(3,w/2)-w}a${Math.min(3,w/2)} ${Math.min(3,w/2)} 0 0 1 ${-Math.min(3,w/2)} ${-Math.min(3,w/2)}v${2*Math.min(3,w/2)-10}a${Math.min(3,w/2)} ${Math.min(3,w/2)} 0 0 1 ${Math.min(3,w/2)} ${-Math.min(3,w/2)}z`:''}),g('text',{class:'e',x:X-8,y:y+9,'text-anchor':'end'},d.t),(t=>{ t.append(g('tspan',{class:'v'},d.a),' de '+d.b); return t; })(g('text',{x:A-F+9,y:y+9}))],d.on,d.hace,d.info); })); }
    const ponLluvia=id=>()=>{ calla(); if (selectorLluvia.value===id) return; selectorLluvia.value=id; selectorLluvia.dispatchEvent(new Event('change')); };
    const pct=v=>enKm ? mEv ? nf(100*v/mEv,1)+' % de los '+kms(mEv)+' km evaluados' : '' : nEv ? nf(100*v/nEv,1)+' % de lo evaluado' : '', quienes=()=>mayus(enKm?'kilómetros de '+nombra(2)+' con agua':nombra(2)+' que se inundan'), ademas=c=>que==='todo' ? 'Y '+largoT(c.m)+' de vías con agua' : '';
    let horas=null; function graficos() {
      if ($('inunPanel').hidden || !V) return; const id=selectorLluvia.value, todo1=que==='todo'; tiposG(); lugaresG(); viasG();
      columnas('nG1',PERIODOS.map(p=>{ const c=deLluvia('T'+p); return {t:p,v:c?c.v:null,on:id==='T'+p?2:0,hace:ponLluvia('T'+p),info:[c?mayus(valor(c.v)):'Calculando','Tormenta de '+p+' años de periodo de retorno',c?pct(c.v):'',c?ademas(c):'']}; })); $('nG1t').textContent=quienes()+', por periodo de retorno en años';
      renglones('nG2',eventos.map(e=>{ const c=deLluvia(e.id), [t,...x]=e.nombre.split(' · '); return {t,v:c?c.v:null,on:id===e.id?2:0,hace:ponLluvia(e.id),info:[c?mayus(valor(c.v)):'Calculando',t+(x.length?' · '+x.join(' · '):''),c?pct(c.v):'',c?ademas(c):'']}; }),112); $('nG2t').textContent=quienes()+' en el modelo';
      const n=CLASES.map(()=>0), clase=(d,v)=>{ let i=CLASES.length-1; while (i>0 && !mas(d,CLASES[i][0])) i--; n[i]+=v; }; let tot=0; for (const f of filas) if (!enKm && f.k<NT) { clase(f.d,1); tot++; } else if (enKm) for (let i=V.ini[f.e];i<V.ini[f.e+1];i++) { const d=res.X.max[V.c[i]]; if (mas(d,umbral)) { clase(d,V.l[i]); tot+=V.l[i]; } }
      columnas('nG3',CLASES.map(([d,t],i)=>({t:t.replace('más de ','>'),v:n[i],on:true,info:[mayus(valor(n[i])),(i===5?'':'Entre ')+t.replace('–',' y ').replace('más','Más')+' cm de agua',tot?nf(100*n[i]/tot,1)+' % de lo inundado':'']}))); $('nG3t').textContent=mayus(enKm?'kilómetros de '+nombra(2):nombra(2))+' por profundidad máxima, en centímetros';
      const q=new Map(), pon=(s,i,v)=>{ if (!q.has(s)) q.set(s,[0,0,0]); q.get(s)[i]+=v; }; if (enKm) for (const f of filas) for (let i=V.ini[f.e];i<V.ini[f.e+1];i++) { if (mas(res.X.max[V.c[i]],umbral)) pon(K.sec[V.c[i]]&127,0,V.l[i]); } else { for (let k=0;k<NT;k++) if (cuenta[k]) { pon(SEC[k]&127,1,1); if (zona[k]!==255) pon(SEC[k]&127,2,1); } for (const f of filas) if (f.k<NT) pon(SEC[f.k]&127,0,1); }
      const L=[...q].filter(([,o])=>o[0]).sort((a,b)=>b[1][0]-a[1][0] || PARR.indexOf(I.sectores[a[0]][2])-PARR.indexOf(I.sectores[b[0]][2]) || I.sectores[a[0]][1].localeCompare(I.sectores[b[0]][1],'es')); $('nG5').parentNode.hidden=!L.length; if (L.length) renglones('nG5',L.slice(0,8).map(([s,o])=>({t:I.sectores[s][1],v:o[0],on:true,hace:()=>alSector(s),info:[mayus(valor(o[0])),I.sectores[s][1]+(enKm?'':' tiene '+ent(o[1])+(o[2]<o[1]?', '+ent(o[2])+' evaluadas':'')),'Pulsa para verlo en la tabla y en el mapa']})),150); $('nG5t').textContent=quienes()+' por sector catastral'+(L.length>8?', los ocho con más':'');
      const nada=que!=='todo' && !(enKm?mEv:nEv); for (const i of ['nG1','nG2','nG3']) $(i).parentNode.hidden=nada; grafHoras(); if (nada) $('nG4').parentNode.hidden=true;
    }
    // qué se inunda, por tipo: siempre están todos, para comparar y para elegir
    function tiposG() {
      const F=$('nG6').parentNode; F.hidden=!res; if (!res) return; const n=new Map(), vi=[0,0], ve=k=>{ if (!n.has(k)) n.set(k,[0,0,0]); return n.get(k); }; for (let k=0;k<NT;k++) { const o=ve(tipoDe(k)); o[2]++; if (zona[k]!==255) o[1]++; } for (const f of todas) if (f.k<NT) ve(tipoDe(f.k))[0]++; else vi[0]+=f.x; for (let r=0;r<NV;r++) vi[1]+=Math.min(VIN[r],largo[r]);
      const L=[...n].filter(([,o])=>o[0]).sort((a,b)=>b[1][0]-a[1][0]||a[0]-b[0]), va=v=>()=>{ calla(); ponQue(que===v?'todo':v); };
      partes('nG6',[{t:'Vías',v:vi[0],de:vi[1],a:kms(vi[0]),b:kms(vi[1])+' km',on:que[0]==='v'?2:1,hace:va('v'),info:[largoT(vi[0])+' de vías con agua',nf(100*vi[0]/vi[1],1)+' % de los '+kms(vi[1])+' km evaluados','Pulsa para contar solo las vías']},...L.map(([t,o])=>({t:TIPO[t][0],v:o[0],de:o[1],a:ent(o[0]),b:ent(o[1]),on:que==='t:'+t?2:1,hace:va('t:'+t),info:[ent(o[0])+' '+nombra(o[0],'t:'+t),nf(100*o[0]/o[1],0)+' % de las '+ent(o[1])+' que cubre el modelo'+(o[2]>o[1]?'; hay '+ent(o[2]-o[1])+' más sin evaluar':''),que==='t:'+t?'Pulsa para volver a contar todo':'Pulsa para contar solo este tipo']}))],150,104);
      const baja=t=>t[0].toLowerCase()+t.slice(1), sin=[...n].filter(([,o])=>!o[0]&&o[1]).map(([t])=>baja(TIPO[t][0])).sort((a,b)=>a.localeCompare(b,'es')), no=[...n].filter(([,o])=>!o[1]).map(([t])=>baja(TIPO[t][0])).sort((a,b)=>a.localeCompare(b,'es')), c=$('nSin'); c.replaceChildren(); if (sin.length) c.append(punto('Sin agua: '),sin.join(', ')+'. '); if (no.length) c.append(punto('Sin evaluar: '),no.join(', ')+'.');
    }
    // equipamientos y servicios con agua, agrupados por nombre
    let abiertos=false; const deLugar=new Map(); for (let k=0;k<NT;k++) { const t=tipoDe(k); if (PRIO[t]===undefined) continue; const q=nombre(k)+'|'+t; deLugar.set(q,(deLugar.get(q)||0)+1); }
    function lugares() { const G=new Map(); for (const f of todas) if (f.k<NT && PRIO[tipoDe(f.k)]!==undefined) { const q=nombre(f.k)+'|'+tipoDe(f.k); let o=G.get(q); if (!o) G.set(q,o={n:nombre(f.k),t:tipoDe(f.k),c:0,de:deLugar.get(q),f}); o.c++; if (f.d>o.f.d) o.f=f; } return [...G.values()].sort((a,b)=>PRIO[a.t]-PRIO[b.t]||b.f.d-a.f.d||a.n.localeCompare(b.n,'es')); }
    function lugaresG() {
      const F=$('nLugares').parentNode, L=que==='todo'&&res ? lugares() : []; F.hidden=!L.length; if (!L.length) return; const u=$('nLugares'), m=abiertos ? L.length : Math.min(7,L.length); $('nLugaresT').textContent=L.length+(L.length===1?' lugar':' lugares')+' con agua en alguna de sus partes. Pulsa uno para ir a verlo';
      u.replaceChildren(...L.slice(0,m).map(o=>{ const li=document.createElement('li'), b=document.createElement('button'), s=document.createElement('small'), d=document.createElement('b'); b.type='button'; d.textContent=hondura(o.f.d); s.textContent=(o.n?D.tipo.get(o.t).nombre:'Sin nombre registrado')+(o.de>1?' · '+ent(o.c)+' de '+ent(o.de)+(o.f.k<NB?' edificaciones':''):''); const t=document.createElement('span'); t.append(o.n||TIPO[o.t][0],s); b.append(t,d); b.style.setProperty('--c',D.tipo.get(o.t).color); b.addEventListener('click',()=>vuela(o.f.k)); li.append(b); return li; })); const v=$('nMas'); v.hidden=L.length<=7; v.textContent=abiertos?'Ver menos':'Ver los '+L.length; v.setAttribute('aria-expanded',String(abiertos));
    }
    $('nMas').addEventListener('click',()=>{ abiertos=!abiertos; lugaresG(); });
    // vías: kilómetros con agua por tipo y las calles con más
    function viasG() {
      const F=$('nG7').parentNode, si=res && (que==='todo'||enKm); F.hidden=!si; if (!si) return; const t=new Map(), N=new Map(); let sin=0, tot=0; for (let r=0;r<NV;r++) { const o=t.get(VT[r].t)||t.set(VT[r].t,[0,0]).get(VT[r].t); o[1]+=Math.min(VIN[r],largo[r]); } for (const f of todas) if (f.k>=NT) { const v=VT[f.k-NT]; t.get(v.t)[0]+=f.x; tot+=f.x; if (que==='todo'||cuenta[f.k]) { if (v.n) { const o=N.get(v.n)||N.set(v.n,[0,f]).get(v.n); o[0]+=f.x; if (f.d>o[1].d) o[1]=f; } else sin+=f.x; } }
      F.hidden=!tot; if (!tot) return; partes('nG7',[...t].filter(([,o])=>o[0]).sort((a,b)=>b[1][0]-a[1][0]).map(([k,o])=>({t:VIA[k],v:o[0],de:o[1],a:kms(o[0]),b:kms(o[1])+' km',on:que==='v:'+k?2:1,hace:()=>{ calla(); ponQue(que==='v:'+k?'v':'v:'+k); },info:[largoT(o[0])+' con agua',VIA[k]+': '+nf(100*o[0]/o[1],1)+' % de los '+kms(o[1])+' km evaluados',que==='v:'+k?'Pulsa para volver a contar todas las vías':'Pulsa para contar solo este tipo de vía']})),150,104);
      const L=[...N].sort((a,b)=>b[1][0]-a[1][0]).slice(0,8), h=$('nG8').parentNode; h.hidden=!L.length; if (L.length) { renglones('nG8',L.map(([n,[v,f]])=>({t:n.replace(/^Avenida /,'Av. ').replace(/^(.{25}).{2,}$/,'$1…'),v,on:true,hace:()=>{ calla(); vuela(f.k); },info:[largoT(v)+' con agua',n,'Hasta '+hondura(f.d)+' de agua. Pulsa para ir a verla']})),158,v=>largoT(v),64); $('nG8t').textContent='Largo con agua'+(sin?'. En vías sin nombre registrado hay otros '+largoT(sin):''); }
    }
    function grafHoras() {
      const s=$('nG4'), F=s.parentNode; F.hidden=!res || res.G<2 || res.G!==weatherSeries.length; if (F.hidden) return; const k=enKm?1000:1, A=s.clientWidth||372, H=118, x0=34, y0=H-19, y1=12, G=res.G, c0=Array.from({length:G},(_,i)=>deHora(i)), v=c0.map(q=>q.v/k), m=Math.max(enKm?.01:1,...v), paso=[.01,.02,.05,.1,.2,.5,1,2,5,10,20,25,50,100,200,250,500,1000,2000,2500,5000].find(p=>(enKm||p>=1)&&m/p<=3.2)||10000, tope=Math.max(m,Math.ceil(m/paso-1e-9)*paso), x=i=>x0+(A-x0-4)*(i+.5)/G, y=q=>y0-(y0-y1)*q/tope, d=v.map((q,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(q).toFixed(1)).join('');
      s.style.height=H+'px'; s.setAttribute('viewBox','0 0 '+A+' '+H); const N=[]; for (let i=0;i*paso<=tope+paso*.01;i++) { const q=i*paso; N.push(g('line',{class:q?'reja':'eje',x1:x0,x2:A,y1:Math.round(y(q))+.5,y2:Math.round(y(q))+.5}),g('text',{x:x0-6,y:y(q)+4,'text-anchor':'end'},paso<1?nf(q,paso<.1?2:1):ent(q))); }
      const dis=weatherSeries[0].hora!==undefined, hh=res.ints[0].i1===res.ints[0].i0; let cada=hh?12:1; while (cada<G && G/cada*(dis?46:78)>A-x0) cada*=2; for (let i=dis?11:Math.floor(cada/2);i<G;i+=cada) N.push(x(i)>A-(dis?20:38) ? g('text',{x:A,y:H-4,'text-anchor':'end'},cuando(i)) : g('text',{x:x(i),y:H-4,'text-anchor':'middle'},cuando(i)));
      N.push(g('path',{class:'area',d:d+`L${x(G-1)} ${y0}L${x(0)} ${y0}z`}),g('path',{class:'linea',d})); const c=g('line',{class:'cursor',y1:y1-6,y2:y0}), p=g('circle',{class:'punto',r:4.5}); N.push(c,p); s.replaceChildren(...N); horas={x,y,v,c0,c,p,A,x0,G}; mueve();
      const q=enKm?'Kilómetros de '+nombra(2):mayus(nombra(2)); $('nG4t').textContent=q+' con agua en cada momento. Toca una hora para verla en el mapa'; s.setAttribute('aria-label',q+' con agua en cada momento: el máximo es '+(enKm?nf(m,1)+' km':ent(m))+', en '+cuando(v.indexOf(m)));
    }
    function mueve(i=weatherIndex) { if (!horas || !res || i>=horas.G) return; const X=horas.x(i); horas.c.setAttribute('x1',X); horas.c.setAttribute('x2',X); horas.p.setAttribute('cx',X); horas.p.setAttribute('cy',horas.y(horas.v[i])); }
    const enX=e=>{ const r=$('nG4').getBoundingClientRect(); return Math.max(0,Math.min(horas.G-1,Math.floor((e.clientX-r.left-horas.x0)/(horas.A-horas.x0-4)*horas.G))); };
    $('nG4').addEventListener('pointermove',e=>{ if (!horas) return; const i=enX(e), c=horas.c0[i]; mueve(i); dice(e,mayus(valor(c.v))+(enKm?'':' con agua'),que==='todo'?largoT(c.m)+' de vías con agua':'',cuando(i)); }); $('nG4').addEventListener('pointerleave',()=>{ mueve(); calla(); }); $('nG4').addEventListener('click',e=>{ if (!horas) return; reproducirHoras(false); const i=enX(e); ponModo('hora'); selectWeatherHour(i); });
    const punto=v=>{ const a=document.createElement('b'); a.textContent=v; return a; };
    function cifras() {
      const E=filas.filter(f=>f.k<NT), Vv=filas.filter(f=>f.k>=NT), n=E.length, m=Vv.reduce((s,f)=>s+f.x,0), a=$('nAviso'), vivo=selectorLluvia.value==='vivo', doble1=que==='todo'; a.hidden=Boolean(res); if (!res) a.textContent=weatherLoading ? 'Cargando la lluvia…' : vivo ? 'No llegaron datos de lluvia en vivo. Elige una tormenta o una lluvia que ya ocurrió.' : 'Calculando…'; $('nCuerpo').hidden=!res; if (!res) return;
      const con=' con '+nombreLluvia(), dur=vivo?con:' durante '+nombreLluvia(), nada=!doble1 && !(enKm?mEv:nEv), K1=t=>{ const e=document.createElement('small'); e.textContent=t; return e; }; $('nHeroe').classList.toggle('dos',doble1); $('nHeroe2').hidden=!doble1; $('nTotal').replaceChildren(nada?'–':enKm?kms(m):ent(n),...(enKm&&!nada?[K1(' km')]:[])); $('nTotalT').textContent=nada ? nombra(2)+' sin evaluar' : doble1 ? nombra(n)+(n===1?' se inunda':' se inundan') : enKm ? 'de '+nombra(2)+' con agua'+dur : nombra(n)+(n===1?' se inunda':' se inundan')+con; $('nKm').replaceChildren(kms(m),K1(' km'));
      const s=$('nSub'), p=(v,t)=>nf(t?100*v/t:0,1)+' %'; if (doble1) s.replaceChildren(mayus(con.trim())+'. Son el ',punto(p(n,nEv)),' de las '+ent(nEv)+' edificaciones y obras y el ',punto(p(m,mEv)),' de los '+kms(mEv)+' km de vías que cubre el modelo. Otras ',punto(ent(nFu)),' y ',punto(kms(mFu)+' km'),' quedan fuera de él.'); else if (nada) s.replaceChildren('Las 12 cuencas simuladas no cubren nada de lo que hay ('+(enKm?kms(mFu)+' km':ent(nFu))+'). No quiere decir que esté a salvo.'); else if (enKm) s.replaceChildren('El modelo cubre '+kms(mEv)+' km y pone agua en el ',punto(p(m,mEv)),'. Fuera de él hay otros ',punto(kms(mFu)+' km'),'.'); else s.replaceChildren('El modelo cubre '+ent(nEv)+' y se inunda el ',punto(p(n,nEv)),'.',...(nFu?[' Fuera de él hay ',punto(ent(nFu)),' más.']:[]));
      if (modo==='hora') { const c=deHora(weatherIndex); s.append(document.createElement('br'),punto(cuando(weatherIndex)+': '+(enKm?largoT(c.m):ent(c.n))),(enKm?' con agua':doble1?' con agua y '+largoT(c.m)+' de vías':' con agua')+' en ese momento.'); }
      $('nClave').firstElementChild.lastChild.textContent=modo==='hora' ? 'Con agua a esa hora' : 'Se inunda'; $('nClave').lastElementChild.hidden=doble1; $('nClave').lastElementChild.lastChild.textContent=enKm?'Edificaciones y obras':'Lo que no se cuenta';
      const d=E.map(f=>f.d), t2=comp.get('T2'), clase=q=>todas.filter(q).length; let KP;
      if (enKm) { let dos=0; const L=[]; for (const f of Vv) for (let i=V.ini[f.e];i<V.ini[f.e+1];i++) { const v=res.X.max[V.c[i]]; if (!mas(v,umbral)) continue; L.push([v,V.l[i]]); if (t2 && mas(t2.kx[V.c[i]],umbral)) dos+=V.l[i]; } L.sort((x,y)=>x[0]-y[0]); let h=0, md=0; for (const [v,l] of L) { h+=l; if (h>=m/2) { md=v; break; } } KP=[['Con más de 30 cm',largoT(sobre(.3))],['Con más de 60 cm',largoT(sobre(.6))],['Tramos con agua',ent(Vv.length)],['Profundidad mediana',m?hondura(md):'–'],['Profundidad máxima',m?hondura(Vv.reduce((x,f)=>Math.max(x,f.d),0)):'–'],['Con agua ya con la de 2 años',t2?largoT(dos):'…']]; }
      else if (doble1) KP=[['Viviendas',ent(clase(f=>f.k<NB&&D.t[f.k]===VIV)),'t:1'],['Otras edificaciones',ent(clase(f=>f.k<NB&&D.t[f.k]!==VIV)),'e'],['Obras e instalaciones',ent(clase(f=>f.k>=NB&&f.k<NT)),'o'],['Profundidad mediana',n?hondura(mediana(d)):'–'],['Con más de 60 cm',ent(d.filter(v=>mas(v,.6)).length)],['Se inundan ya con la de 2 años',t2?ent(E.filter(f=>f.T===2).length):'…']];
      else KP=[['Profundidad mediana',n?hondura(mediana(d)):'–'],['Profundidad máxima',n?hondura(d.reduce((x,y)=>Math.max(x,y),0)):'–'],['Con más de 60 cm',ent(d.filter(v=>mas(v,.6)).length)],conPisos ? ['De un piso, con más de 1,2 m',ent(E.filter(f=>mas(f.d,1.2) && D.pisos[f.k]===1).length)] : ['Con más de 1,2 m',ent(E.filter(f=>mas(f.d,1.2)).length)],['Se inundan ya con la de 2 años',t2?ent(E.filter(f=>f.T===2).length):'…'],['Horas con agua, mediana',n?ent(mediana(E.map(f=>f.h))):'–']];
      $('nKpis').replaceChildren(...KP.map(([t,v,q])=>{ const e=document.createElement(q?'button':'div'), x=document.createElement('span'); x.textContent=t; e.append(x,punto(v)); if (q) { e.type='button'; e.title='Contar solo '+nombra(2,q); e.addEventListener('click',()=>ponQue(q)); } return e; })); $('nVerTabla').textContent=$('inunTabla').hidden ? 'Ver la tabla' : 'Cerrar la tabla'; $('nVerTabla').disabled=$('nCsv').disabled=!filas.length;
    }
    function notas() {
      const cm=Math.round(umbral*100), P=(...t)=>{ const p=document.createElement('p'); p.append(...t); return p; }; let n=0, m=0; for (let k=0;k<NT;k++) if (zona[k]===255) n++; for (let r=0;r<NV;r++) m+=largo[r]-Math.min(VIN[r],largo[r]);
      $('nComo').replaceChildren(P('Una edificación o una obra se cuenta cuando al menos 1 m² de su planta tiene más de '+cm+' cm de agua en algún momento de la lluvia. Una vía, cuando al menos 5 m de su eje pasan de ese mínimo; de ella se suman solo los metros con agua.'),P('La profundidad va desde el terreno, no desde el piso: si la casa está levantada sobre el suelo, adentro llega menos agua. En los tanques y paneles elevados cuenta el agua que pasa de su base, y en los muelles la que pasa del tablero.'),P('En el mapa, las edificaciones, piscinas, tanques, paneles y muelles se pintan enteros. Las canchas, parques, cementerios, rellenos y vías, solo donde hay agua.'),P('Cada edificación cuenta una vez, tenga los pisos que tenga. Un colegio o un hotel con cinco bloques son cinco.'),P('«Desborde» es agua que sale del cauce; «charca», agua que se junta en una hondonada.'),P('El sector sale de la clave catastral. Donde no hay clave se usó el de la vivienda más próxima que sí la tiene, y en la tabla va con el signo ≈.'),P('El ID empieza con E en las edificaciones y con O en las demás obras, y sigue con el campo id de su capa en Infraestructura_SantaCruz.gpkg. En las vías empieza con V y sigue con el número de elemento en vias_santa_cruz.shp.'));
      $('nLimites').replaceChildren(P('Los caudales no están calibrados con aforos. El terreno va en celdas de 10 m, que no ven muros, cunetas, alcantarillas ni pasos de agua bajo las vías, y no entra la marea. Donde una vía cruza un cauce por un puente o una alcantarilla, el modelo puede marcar agua que en realidad pasa por debajo.'),P(V ? ent(n)+' edificaciones y obras y '+kms(m)+' km de vías están fuera de las 12 cuencas simuladas: la franja de Puerto Ayora que escurre directo al mar, Baltra y sitios dispersos. No quiere decir que estén a salvo.' : ''));
    }
    const busca=n=>{ for (let k=0;k<NT;k++) if (nombre(k)===n) return k; return -1; }, UPC=busca('UPC La Cascada'), PARQUE=busca('Parque La Cascada'), enlace=(t,h)=>{ const a=document.createElement('a'); a.href=h; a.target='_blank'; a.rel='noopener'; a.textContent=t; return a; };
    function contraste() {
      const c=comp.get(EVENTO), o=$('nContraste'), P=(...t)=>{ const p=document.createElement('p'); p.append(...t); return p; }; if (!c) { o.replaceChildren(P('Calculando…')); return; } let t=0, a=0, b=0, m=0; for (let e=0;e<C.n;e++) { const k=C.ed[e]; if (k<NB && D.t[k]===VIV && mas(c.max[e],umbral)) { t++; const q=sector(k)[2]; if (q==='Puerto Ayora') a++; else if (q==='Bellavista') b++; } } for (let e=0;e<V.n;e++) if (mas(c.hv[e],umbral)) m+=moja(e,c.kx);
      const T0=document.createElement('table'), f=(...v)=>{ const r=T0.insertRow(); v.forEach((x,i)=>{ const e=document.createElement(T0.rows.length===1?'th':'td'); e.textContent=x; r.append(e); }); }; f('Lluvia del 30–31 oct 2026','Modelo','Registro'); f('Viviendas en Puerto Ayora',ent(a),ent(OFICIAL.ayora)); f('Viviendas en Bellavista',ent(b),ent(OFICIAL.bellavista)); f('Viviendas en otros sitios',ent(t-a-b),'–'); f('Viviendas en total',ent(t),ent(OFICIAL.total)); f('Vías',kms(m)+' km',kms(OFICIAL.vias)+' km');
      const e=UPC<0?-1:C.de[UPC], d=e<0?0:c.max[e]; let q0=0, q1=0; if (PARQUE>=0) for (let k=0;k<NB;k++) if (D.t[k]===VIV && Math.hypot(centro[k*2]-centro[PARQUE*2],centro[k*2+1]-centro[PARQUE*2+1])<=150) { q0++; const i=C.de[k]; if (i>=0 && mas(c.max[i],umbral)) q1++; }
      o.replaceChildren(T0,P('El registro es el ',enlace('informe de situación n.º 70','https://www.gestionderiesgos.gob.ec/wp-content/uploads/2026/11/SitRep-No-70-Lluvias-29082026-al-03112026-14h00-1.pdf'),' de la Secretaría Nacional de Gestión de Riesgos, con corte del 3 de noviembre de 2026 y cifras en evaluación.'),P('En Puerto Ayora el modelo marca '+nf(a/OFICIAL.ayora,1)+' veces las viviendas registradas; en Bellavista, '+nf(b/OFICIAL.bellavista,1)+'. En las vías no se mide lo mismo: el registro cuenta metros afectados y el modelo, todo metro de eje con más de '+Math.round(umbral*100)+' cm de agua.'),P('Donde más se aparta es en La Cascada. El Municipio informó entre 2 y 3 m de agua en cerca del 70 % del barrio (',enlace('Teleamazonas','https://www.teleamazonas.com/actualidad/noticias/ecuador/situacion-santa-cruz-inundaciones-galapagos-131892/'),'); a menos de 150 m de su parque el modelo moja '+ent(q1)+' de '+ent(q0)+' viviendas, y a la UPC, que el informe da por afectada, '+(mas(d,umbral)?'le pone '+hondura(d)+' de agua.':'la deja seca.')),P('El Hospital República del Ecuador también sale en el informe y está fuera de las cuencas simuladas. Que algo no esté en rojo no quiere decir que esté a salvo.'));
    }

    // ---- tabla: todo lo que se inunda, con filtro, orden y vuelo a cada sitio
    const ORIGEN=['Desborde','Charca'], agua=f=>ORIGEN[f.q], anios=f=>!f.T?'…':f.T===999?'Más de 100 años':f.T+' años', nsec=k=>(aprox(k)&&sector(k)[0]?'≈ ':'')+sector(k)[1], esV=f=>f.k>=NT, obraDe=k=>k>=NB&&k<NT?OB[k-NB]:null, cuencaDe=k=>R[zona[k]]?.basin.code||'–';
    const pisosDe=k=>k<NB?D.pisos[k]:0, altoDe=k=>{ const b=obraDe(k); return k<NB ? D.h[k]/100 : b && [33,44,45].includes(forma(b)) ? b.h||0 : 0; }, cotaDe=f=>{ const b=obraDe(f.k); return f.k<NB ? D.cota[f.k]/10 : b ? b.cota??ground(centro[f.k*2]/1000,centro[f.k*2+1]/1000)*1000 : ground(K.x[f.c]/1000,K.z[f.c]/1000)*1000; }, grande=k=>k<NT ? planta[k] : largo[k-NT], sitio=f=>esV(f) ? [K.x[f.c],K.z[f.c]] : [centro[f.k*2],centro[f.k*2+1]], medida=(v,f)=>esV(f) ? ent(v)+' m' : ent(v)+' m²';
    const COL=[['id','ID',f=>cod(f.k),f=>(f.k<NB?0:esV(f)?2e6:1e6)+(f.k<NB?ID[f.k]:esV(f)?VID[f.k-NT]:f.k),1],['nom','Nombre',f=>nombre(f.k)||'–',f=>nombre(f.k)||'zzz',1],['tipo','Tipo',f=>tipoT(f.k),f=>tipoT(f.k),1],['sec','Sector',f=>nsec(f.k),f=>sector(f.k)[1],1],['cu','Cuenca',f=>cuencaDe(f.k),f=>zona[f.k],1],['d','Profundidad (m)',f=>nf(f.d),f=>f.d],['q','Tipo de agua',agua,f=>f.q,1],['ini','Empieza',f=>cuando(f.ini),f=>f.ini,1],['pico','Máximo',f=>cuando(f.pico),f=>f.pico,1],['h','Horas con agua',f=>ent(f.h),f=>f.h],['x','Extensión con agua',f=>medida(f.x,f),f=>f.x],['m','Parte con agua',f=>Math.round(f.m*100)+' %',f=>f.m],['T','Se inunda desde',anios,f=>f.T,1],['pl','Tamaño',f=>medida(grande(f.k),f),f=>grande(f.k)],['p','Pisos',f=>pisosDe(f.k)||'–',f=>pisosDe(f.k)],['alt','Altura (m)',f=>altoDe(f.k)?nf(altoDe(f.k),1):'–',f=>altoDe(f.k)],['co','Cota (m)',f=>nf(cotaDe(f),1),f=>cotaDe(f)],['clave','Clave catastral',f=>f.k<NB?CLAVE[f.k]||'Sin clave':'–',f=>f.k<NB&&CLAVE[f.k]||'zzz',1]];
    const ALTO=29, sinTilde=t=>t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); let vista=[], elegida=-1, desde=-1;
    $('ntCabeza').append(...COL.map(([c,t,,,i])=>{ const h=document.createElement('th'), b=document.createElement('button'); h.scope='col'; if (i) h.className='i'; b.type='button'; b.textContent=t; b.addEventListener('click',()=>{ orden={c,s:orden.c===c?-orden.s:i?1:-1}; $('ntCaja').scrollTop=0; lista(); }); h.append(b); return h; }));
    function cuentaFilas(L) { const n=L.filter(f=>!esV(f)).length, m=L.reduce((s,f)=>esV(f)?s+f.x:s,0), v=L.length-n, t=[]; if (n || !v) t.push(ent(n)+' '+nombra(n)); if (v) t.push(ent(v)+(v===1?' tramo':' tramos')+' de vía ('+largoT(m)+' con agua)'); return t.join(' y '); }
    function lista() {
      if ($('inunTabla').hidden) return; const s=$('ntSector'), v=s.value, n=new Map(); for (const f of filas) { const q=SEC[f.k]&127; n.set(q,(n.get(q)||0)+1); }
      s.replaceChildren(new Option('Todos',''),...[...n].sort((a,b)=>I.sectores[a[0]][1].localeCompare(I.sectores[b[0]][1],'es')).map(([q,c])=>new Option(I.sectores[q][1]+' ('+ent(c)+')',q))); s.value=n.has(+v)&&v!==''?v:'';
      const q=sinTilde($('ntBusca').value.trim()), num=/^\d+$/.test(q), KO=COL.find(c=>c[0]===orden.c)[3]; vista=filas.filter(f=>(s.value===''||(SEC[f.k]&127)===+s.value) && (!q||cod(f.k).toLowerCase()===q||(num&&cod(f.k).slice(1)===q)||(f.k<NB&&q.length>3&&CLAVE[f.k].includes(q))||(!num&&(sinTilde(nombre(f.k)).includes(q)||sinTilde(tipoT(f.k)).includes(q)||sinTilde(sector(f.k)[1]).includes(q)||cuencaDe(f.k).toLowerCase()===q))));
      vista.sort((a,b)=>{ const x=KO(a), y=KO(b); return (typeof x==='string' ? x.localeCompare(y,'es') : x-y)*orden.s || b.d-a.d || a.k-b.k; });
      COL.forEach(([c],i)=>{ const h=$('ntCabeza').children[i]; if (orden.c===c) h.setAttribute('aria-sort',orden.s>0?'ascending':'descending'); else h.removeAttribute('aria-sort'); });
      $('ntCuenta').textContent=!res ? '' : (vista.length===filas.length ? '' : ent(vista.length)+' de '+ent(filas.length)+' filas: ')+cuentaFilas(vista)+' · '+nombreLluvia().replace(/^la |^los /,''); desde=-1; renglon();
    }
    function renglon() { // solo se arman las filas que caben en la caja
      const c=$('ntCaja'), a=Math.max(0,Math.floor(c.scrollTop/ALTO)-6), n=Math.ceil((c.clientHeight||300)/ALTO)+14; if (a===desde) return; desde=a; const cuerpo=$('ntFilas'), hueco=h=>{ const r=document.createElement('tr'), d=document.createElement('td'); r.className='hueco'; r.setAttribute('aria-hidden','true'); d.colSpan=COL.length; d.style.height=h+'px'; r.append(d); return r; };
      if (!vista.length) { const r=document.createElement('tr'), d=document.createElement('td'); r.className='hueco'; d.colSpan=COL.length; d.className='vacio'; d.textContent=!res?'Sin datos de lluvia.':filas.length?'Nada coincide con el filtro.':'Con esta lluvia el modelo no pone agua en nada de lo que se está contando.'; r.append(d); cuerpo.replaceChildren(r); return; }
      const L=vista.slice(a,a+n), tope=filas.reduce((m,f)=>Math.max(m,f.d),.01), o=[]; if (a) o.push(hueco(a*ALTO)); L.forEach(f=>{ const r=document.createElement('tr'); if (f.k===elegida) r.className='sel'; COL.forEach(([c,,t,,i])=>{ const d=document.createElement('td'); if (i) d.className='i'; if (c==='id') { const b=document.createElement('button'); b.type='button'; b.textContent=t(f); b.title='Ver en el mapa'; d.append(b); } else if (c==='d') { const b=document.createElement('span'); b.className='b'; b.style.setProperty('--p',Math.round(100*f.d/tope)+'%'); d.append(b,t(f)); } else { d.textContent=t(f); if (c==='nom') { d.className='i n'; d.title=nombre(f.k); } } r.append(d); }); r.addEventListener('click',()=>vuela(f.k)); o.push(r); }); const z=vista.length-a-L.length; if (z>0) o.push(hueco(z*ALTO)); cuerpo.replaceChildren(...o);
    }
    $('ntCaja').addEventListener('scroll',renglon,{passive:true}); $('ntBusca').addEventListener('input',()=>{ $('ntCaja').scrollTop=0; lista(); }); $('ntBusca').addEventListener('keydown',e=>{ if (e.key!=='Escape') e.stopPropagation(); }); $('ntSector').addEventListener('change',()=>{ $('ntCaja').scrollTop=0; lista(); if ($('ntSector').value!=='') vuelaSector(+$('ntSector').value); });
    // con la tabla abierta, el sitio queda en la parte libre del mapa
    function va(x,z,d) { let s=0; if (!$('inunTabla').hidden && innerWidth>=760) s=.27*d; const a=camera.position.x-controls.target.x, b=camera.position.z-controls.target.z, m=Math.hypot(a,b)||1; volarA(x+a/m*s,z+b/m*s,d); }
    function vuela(k) {
      elegida=k; desde=-1; if (innerWidth<760) tabla(false); else if (!$('inunTabla').hidden) renglon(); const f=todas.find(q=>q.k===k), v=k>=NT, x=v&&f?K.x[f.c]:centro[k*2], z=v&&f?K.z[f.c]:centro[k*2+1], b=obraDe(k), q=v?via(k-NT):b?{o:b}:{e:k}, r=v?Math.max(80,Math.min(230,f?.x||120))*.66:b&&abierta(k)?Math.max(60,Math.sqrt(planta[k])):45; if (!v && !D.tipo.get(tipoDe(k)).ver) { INFRA.ir({...q,t:tipoDe(k),c:[x,z]}); return; }
      if (REAL.opciones.modo==='clasico') REAL.cambia({modo:'auto'}); if (innerWidth<760) openToolPanel(null); va(x/1000,z/1000,Math.min(.9,Math.max(.2,r*.0042))); const alto=$('inunTabla').hidden?.5:.27; setTimeout(()=>INFRA.abre(q,innerWidth*.5+20,innerHeight*alto),260);
    }
    function vuelaSector(s) { const x=[], z=[]; for (const f of filas) if ((SEC[f.k]&127)===s) { const [a,b]=sitio(f); x.push(a); z.push(b); } if (!x.length) return; const a=mediana(x), b=mediana(z), r=x.map((v,i)=>Math.hypot(v-a,z[i]-b)).sort((p,q)=>p-q)[Math.floor(x.length*.85)]; if (innerWidth<760) openToolPanel(null); va(a/1000,b/1000,Math.min(6,Math.max(.35,r*.0026))); }
    function alSector(s) { calla(); $('ntBusca').value=''; tabla(true); $('ntSector').value=s; $('ntSector').dispatchEvent(new Event('change')); }
    function tabla(v) { $('inunTabla').hidden=!v; $('nVerTabla').setAttribute('aria-expanded',String(v)); $('nVerTabla').textContent=v?'Cerrar la tabla':'Ver la tabla'; if (v) { desde=-1; lista(); } }
    $('nVerTabla').addEventListener('click',()=>tabla($('inunTabla').hidden)); $('ntCerrar').addEventListener('click',()=>{ tabla(false); if (!$('inunPanel').hidden) $('nVerTabla').focus(); });
    // archivo con lo que se está contando; punto y coma y coma decimal, como lo espera Excel en español
    function csv() {
      const c=(v,d)=>v.toFixed(d).replace('.',','), L=[['id','clase','tipo','nombre','parroquia','sector','sector_aproximado','cuenca','profundidad_m','tipo_de_agua','empieza','maximo','horas_con_agua','extension_con_agua','extension_total','unidad','parte_con_agua_pct','se_inunda_desde','pisos','altura_m','cota_terreno_m','capa','id_en_la_capa','gid_catastro','clave_catastral','este_utm15s','norte_utm15s']]; const M=$('inunTabla').hidden ? filas : vista;
      for (const f of [...M].sort((a,b)=>b.d-a.d||a.k-b.k)) { const k=f.k, s=sector(k), v=esV(f), [x,z]=sitio(f); L.push([cod(k),k<NB?'Edificación':v?'Vía':'Obra',tipoT(k),nombre(k),s[2],s[1],aprox(k)?'sí':'no',cuencaDe(k),c(f.d,2),agua(f),cuando(f.ini),cuando(f.pico),f.h,c(f.x,1),c(grande(k),1),v?'m':'m2',Math.round(f.m*100),anios(f),pisosDe(k)||'',altoDe(k)?c(altoDe(k),1):'',c(cotaDe(f),1),k<NB?'edificaciones':v?'vias_santa_cruz':'obras',cod(k).slice(1),k<NB&&D.gid[k]||'',k<NB&&CLAVE[k]?'="'+CLAVE[k]+'"':'',c(803250+x,1),c(9932000-z,1)]); }
      const a=document.createElement('a'), u=URL.createObjectURL(new Blob(['\ufeff'+L.map(r=>r.map(v=>/[;"\n]/.test(v)?'"'+String(v).replace(/"/g,'""')+'"':v).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'})); a.href=u; a.download=((que==='todo'?'Infraestructura inundada':mayus(nombra(2))+' con agua')+' Santa Cruz '+nombreLluvia().replace(/^la |^los /,'')+'.csv').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9 ._-]/g,'-').replace(/- /g,' '); document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),30000);
    }
    $('nCsv').addEventListener('click',csv); $('ntCsv').addEventListener('click',csv);

    // ---- mandos
    const L0=$('nLluvia'); L0.innerHTML=$('gEscenario').innerHTML; L0.value=selectorLluvia.value; L0.addEventListener('change',()=>{ selectorLluvia.value=L0.value; selectorLluvia.dispatchEvent(new Event('change')); }); selectorLluvia.addEventListener('change',()=>{ L0.value=selectorLluvia.value; $('nCuerpo').classList.add('pasado'); });
    $('nUmbral').addEventListener('change',()=>{ umbral=+$('nUmbral').value; todo(); });
    { // qué se cuenta: el mismo menú en el panel y en la tabla
      const G=new Map(); for (const t of D.tipo.values()) { if (!t.n) continue; if (!G.has(t.grupo)) G.set(t.grupo,[]); G.get(t.grupo).push(t.id); } const og=(t,L)=>{ const o=document.createElement('optgroup'); o.label=t; o.append(...L); return o; }, enV=[...new Set(VT.map(t=>t.t))].sort((a,b)=>a-b);
      for (const s of [$('nQue'),$('ntQue')]) { s.replaceChildren(new Option('Toda la infraestructura','todo'),og('Vías',[new Option('Todas las vías','v'),...enV.map(t=>new Option(VIA[t],'v:'+t))]),og('Edificaciones y obras',[new Option('Edificaciones que no son vivienda','e'),new Option('Obras e instalaciones','o')]),...[...G].map(([g,L])=>og(GRUPO(g),[...(L.length>1?[new Option('Todo: '+(GRUPO(g)==='Otros'?'otros usos':g.toLowerCase()),'g:'+g)]:[]),...L.map(t=>new Option(TIPO[t][0],'t:'+t))]))); s.value='todo'; s.addEventListener('change',()=>ponQue(s.value)); }
    }
    function ponQue(v) { if (que===v) return; filtra(v); for (const s of [$('nQue'),$('ntQue')]) s.value=v; $('ntCaja').scrollTop=0; arma(); colorea(); cifras(); graficos(); lista(); }
    function ponModo(m) { if (modo===m) return; modo=m; for (const b of $('nModo').children) b.setAttribute('aria-pressed',String(b.dataset.m===m)); env={}; pintarAgua(); for (const o of W) if (o) o.falta=true; colorea(); cifras(); }
    for (const b of $('nModo').children) b.addEventListener('click',()=>{ if (b.dataset.m==='max') reproducirHoras(false); ponModo(b.dataset.m); });
    // mover la barra del tiempo a mano o reproducirla pide ver la hora, no el máximo
    weatherHour.addEventListener('input',()=>ponModo('hora')); weatherChart.addEventListener('click',()=>ponModo('hora')); $('gHoras').addEventListener('click',()=>{ if (relojHoras) ponModo('hora'); }); for (const id of ['gPrev','gNext','gNow','weatherNow','vAtras','vSigue','vCorre']) $(id)?.addEventListener('click',()=>ponModo('hora'));
    $('nCorre').addEventListener('click',()=>{ if (relojHoras) { reproducirHoras(false); return; } ponModo('hora'); selectWeatherHour(0); reproducirHoras(true); }); const corre=v=>{ $('nCorre').textContent=v?'\u2161 Pausar':'\u25b6 Reproducir'; $('nCorre').setAttribute('aria-pressed',String(v)); };
    function pon(v) { resalta=v; $('nResalta').checked=v; INFRA.modo(0,v); } $('nResalta').addEventListener('change',()=>pon($('nResalta').checked));
    $('nCerrar').addEventListener('click',()=>{ openToolPanel(null); $('inunToggle').focus(); }); $('inunToggle').addEventListener('click',()=>{ if (!$('inunPanel').hidden) { cifras(); graficos(); } });
    window.addEventListener('keydown',e=>{ if (e.key!=='Escape' || attributeDialog.open || !$('fichaInfra').hidden) return; if (!$('inunTabla').hidden) tabla(false); else if (!$('inunPanel').hidden) $('nCerrar').click(); },true); // antes que los demás, para no cerrar dos cosas con una sola tecla
    new ResizeObserver(()=>{ if (res) { graficos(); desde=-1; if (!$('inunTabla').hidden) renglon(); } }).observe($('inunPanel'));
    function todo() { $('nCuerpo').classList.remove('pasado'); arma(); colorea(); for (const o of W) if (o) o.falta=true; env={}; if (res) pintarAgua(); cifras(); notas(); graficos(); lista(); contraste(); }
    function hora() { if (!weatherSeries.length) { serie(); return; } if (ocupado || !res || res.G!==weatherSeries.length) return; if (modo==='hora') { colorea(); for (const o of W) if (o) o.falta=true; cifras(); } mueve(); }

    // ---- vías que se pueden tocar en el mapa: rejilla de 40 m con sus tramos y ficha propia
    let rejilla=null; const vias=new Map(); function via(r) {
      if (vias.has(r)) return vias.get(r); const t=VT[r], q=t.q&&t.q.length>3?t.q:t.p, n=q.length/2, h=t.a/2+.6, A=[], B=[]; for (let i=0;i<n;i++) { const a=Math.max(0,i-1), b=Math.min(n-1,i+1), x=q[b*2]-q[a*2], z=q[b*2+1]-q[a*2+1], l=Math.hypot(x,z)||1; A.push([q[i*2]-z/l*h,q[i*2+1]+x/l*h]); B.push([q[i*2]+z/l*h,q[i*2+1]-x/l*h]); } const p=[...A,...B.reverse()], b=[1e9,1e9,-1e9,-1e9]; for (const [x,z] of p) { b[0]=Math.min(b[0],x); b[1]=Math.min(b[1],z); b[2]=Math.max(b[2],x); b[3]=Math.max(b[3],z); }
      const o={v:r,p,b,y:0,H:0,plano:true,via:{nombre:VIA[t.t],color:'#9fb0b5'},n:t.n,f:[['Superficie',mayus(SUP[t.s]||'sin dato')],['Ancho',nf(t.a,1)+' m'],['Largo del tramo',largoT(largo[r])],['Elemento',VID[r]+' de vias_santa_cruz.shp']],nota:''}; vias.set(r,o); return o;
    }
    function tramo(x,z) {
      if (!rejilla) { rejilla=new Map(); VT.forEach(({q},r)=>{ if (q) for (let i=2;i<q.length;i+=2) { const a=Math.min(q[i-2],q[i])-12, b=Math.min(q[i-1],q[i+1])-12, c=Math.max(q[i-2],q[i])+12, d=Math.max(q[i-1],q[i+1])+12; for (let u=Math.floor(a/40);u<=Math.floor(c/40);u++) for (let v=Math.floor(b/40);v<=Math.floor(d/40);v++) { const k=u*100003+v; let l=rejilla.get(k); if (!l) rejilla.set(k,l=[]); l.push(r,i); } } }); }
      const l=rejilla.get(Math.floor(x/40)*100003+Math.floor(z/40)); if (!l) return null; const px=camera.position.distanceTo(controls.target)*2*Math.tan(camera.fov*Math.PI/360)/innerHeight*1000; let m=1e9, s=-1; for (let j=0;j<l.length;j+=2) { const {q,a}=VT[l[j]], i=l[j+1], X=q[i-2], Z=q[i-1], dx=q[i]-X, dz=q[i+1]-Z, f=Math.max(0,Math.min(1,((x-X)*dx+(z-Z)*dz)/(dx*dx+dz*dz||1))), d=Math.hypot(X+dx*f-x,Z+dz*f-z)-Math.max(a/2+.8,Math.min(8,px*4)); if (d<=0 && d<m) { m=d; s=l[j]; } } return s<0 ? null : via(s);
    }
    // lo que se dice de un elemento en su ficha
    function ficha(q) {
      if (!res) return null; const k=q.v!==undefined ? NT+q.v : q.o ? NB+OB.indexOf(q.o) : q.e, v=k>=NT, r=k-NT, e=v?V.de[r]:C.de[k], d=e<0?0:v?res.hv[e]:res.max[e]; if (v ? VIN[r]<1&&!mas(d,umbral) : zona[k]===255) return {c:'',t:'Fuera del modelo',s:'Ninguna de las 12 cuencas simuladas cubre este sitio.'};
      if (!mas(d,umbral)) { const L=e<0?undefined:T1().find(([,c])=>c && mas(v?c.hv[e]:c.max[e],umbral)); return {c:'',t:'Sin agua con '+nombreLluvia(),s:(L?'Se inunda desde la tormenta de '+L[0]+' años.':'')+(v&&VIN[r]<largo[r]*.98?' El modelo cubre '+largoT(VIN[r])+' de este tramo.':'')}; }
      const f=todas.find(q2=>q2.k===k), alg=v?largoT(f.x)+' de '+largoT(largo[r])+' con agua. ':abierta(k)?Math.round(f.m*100)+' % de su área con agua. ':''; return {c:'si',t:(v?'Con agua':'Se inunda')+': hasta '+hondura(d),s:alg+agua(f)+'. Empieza: '+cuando(f.ini).toLowerCase()+'. Máximo: '+cuando(f.pico).toLowerCase()+'. '+ent(f.h)+(f.h===1?' hora':' horas')+' con agua.'+(f.T&&f.T!==999?' Se inunda desde la tormenta de '+f.T+' años.':'')};
    }
    // en el mapa plano las vías principales vienen en rojo: mientras se señala lo inundado pasan a gris
    let tintas=null, apagadas=false; function apaga(v) { if (apagadas===v) return; apagadas=v; if (!tintas) { tintas=new Map(); detailLayers[2].traverse(o=>{ const t=o.material?.uniforms?.tint?.value; if (t && !tintas.has(t)) tintas.set(t,t.clone()); }); } for (const [t,c] of tintas) if (v) { const l=.18+.72*(c.r*.3+c.g*.55+c.b*.15); t.setRGB(l,l*1.01,l*1.03); } else t.copy(c); }
    function cuadro() {
      apaga(resalta);
      const d=camera.position.distanceTo(controls.target), Q=REAL.M.uInuK, meta=resalta?1:0, a=meta-Q.value; Q.value=Math.abs(a)<.004||reducedMotion.matches ? meta : Q.value+a*.16; uEx.value=exaggeration; uPx.value=2*Math.tan(camera.fov*Math.PI/360)/innerHeight;
      // puntos: aparecen cuando las construcciones ya no se distinguen
      const al=resalta && !document.body.classList.contains('vuelo') ? Math.min(1,Math.max(0,(d-2.6)/1.6)) : 0; uAl.value=al; if (al>0 && !puntos && V) hacePuntos(); if (puntos) { puntos.visible=al>0 && !enKm; uTam.value=renderer.getPixelRatio()*Math.max(5.2,Math.min(8,19/Math.sqrt(d))); }
      const pl=resalta && !REAL.activo && d<40; if (pl && !plantas && V) hacePlantas(); if (plantas) plantas.visible=pl;
      const pa=Q.value>.02 && Boolean(res); if (pa && !panos) hacePanos(); if (panos) { panos.visible=losas.visible=pa && (REAL.activo || resalta); if (REAL.activo) { panos.renderOrder=REAL.V.on?.95:-4.4; losas.renderOrder=REAL.V.on?.95:-1.8; } lejanas.visible=al>0 && REAL.activo && pa; }
      if (!res) return; const ve=$('floodToggle').checked && d<30; let una=false; W.forEach((o,j)=>{ if (!o) return; const on=ve && R[j]!==route && (!o.falta || !una); if (!on) { if (o.mesh && (!ve || R[j]===route)) o.mesh.visible=false; return; } if (o.falta) { una=true; if (!o.mesh) haceAgua(o); pintaAgua(o,j); } o.mesh.visible=o.hay; o.mesh.scale.y=exaggeration; if (REAL.activo) o.mesh.renderOrder=REAL.V.on?.9:-4.6; });
    }
    INFRA.modo(0,true); notas(); cifras(); serie();
    return {serie,hora,corre,envolvente,ficha,tramo,cuadro,pon,modo:ponModo,que:ponQue,tabla,alSector,vuela,csv,get filas(){ return filas; },get todas(){ return todas; },get listo(){ return Boolean(res) && !ocupado && LLUVIAS.every(q=>comp.has(q)); },datos:()=>({D,ID,VID,VIN,SEC,CLAVE,I,OB,VT,NB,NT,NV,centro,planta,largo,zona,C,K,V,W,res,comp,LLUVIAS,nEv,nFu,mEv,mFu,umbral,modo,que,cuando,sector,aprox,nombreLluvia,est,esc,R,enCelda,deCuenca,moja,suma,deLluvia,deHora,lugares,nombre,tipoDe,tipoT,cod,huella,abierta,cuencaDe,cotaDe,altoDe,pisosDe,grande,sitio,cintas,trozos,panos,PRIO,VIA,TIPO})};
  })();
  // ================================================================ sonido ambiente
  // Todo se sintetiza en el navegador (no hay grabaciones): viento y oleaje según el lugar, el tiempo y la altura; aves de día, grillos de noche, lluvia,
  // pasos según el piso, bicicleta, motor de la camioneta y rotores del dron. Se enciende al entrar en el dron o al terreno y calla al salir.
  const SONIDO=(()=>{
    const lim=(v,a,b)=>Math.min(b,Math.max(a,v)), mez=(a,b,t)=>a+(b-a)*t, esc=(a,b,x)=>{ const t=lim((x-a)/(b-a),0,1); return t*t*(3-2*t); }, HZ=32000, VOL=[1.35,.45,0];
    let sem=20261226; const az=()=>{ sem^=sem<<13; sem^=sem>>>17; sem^=sem<<5; return (sem>>>0)/4294967296; }, ent=(a,b)=>a+(b-a)*az();
    let estado=0, ctx=null, A=null, roto=false, ultimo=0, visto=0, calla=0, vig=0; try { const v=localStorage.getItem('sat-sonido'); if (v!==null) estado=lim(Number(v)||0,0,2); } catch {}

    // ---- ruidos y piezas en memoria
    const cose=(d,n,f)=>{ for (let i=0;i<f;i++) { const t=i/f; d[i]=d[i]*Math.sqrt(t)+d[n+i]*Math.sqrt(1-t); } }; // une el final con el principio para que el bucle no se note
    const nuevo=(can,n,hz=HZ)=>new AudioBuffer({numberOfChannels:can,length:n,sampleRate:hz}); function ruido(s,tipo) { const n=Math.round(s*HZ), f=Math.round(.3*HZ), b=nuevo(2,n); for (let k=0;k<2;k++) { const d=new Float32Array(n+f); let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0,m=0; for (let i=-4000;i<n+f;i++) { const w=az()*2-1; let v=w*.5; if (tipo==='rosa') { b0=.99886*b0+w*.0555179; b1=.99332*b1+w*.0750759; b2=.969*b2+w*.153852; b3=.8665*b3+w*.3104856; b4=.55*b4+w*.5329522; b5=-.7616*b5-w*.016898; v=(b0+b1+b2+b3+b4+b5+b6+w*.5362)*.115; b6=w*.115926; } else if (tipo==='pardo') { m=m*.9975+w*.045; v=m*1.25; } if (i>=0) d[i]=v; } cose(d,n,f); b.copyToChannel(d.subarray(0,n),k); } return b; }
    const pieza=(s,can,fn)=>{ const n=Math.round(s*HZ), b=nuevo(can,n); for (let k=0;k<can;k++) fn(b.getChannelData(k),n,k); return b; };
    // golpe amortiguado: seno que decae, sumado en d a partir de i0
    const golpe=(d,i0,f,tau,g,vuelta)=>{ const m=Math.min(Math.round(tau*7*HZ),d.length), w=2*Math.PI*f/HZ, k=Math.exp(-1/(tau*HZ)); let e=g; for (let i=0;i<m;i++) { let j=i0+i; if (j>=d.length) { if (!vuelta) break; j-=d.length; } d[j]+=e*Math.sin(w*i); e*=k; } };
    const chasca=(d,i0,tau,g,a,vuelta)=>{ const m=Math.min(Math.round(tau*7*HZ),d.length), k=Math.exp(-1/(tau*HZ)); let e=g, y=0, z=0; for (let i=0;i<m;i++) { let j=i0+i; if (j>=d.length) { if (!vuelta) break; j-=d.length; } const w=az()*2-1; y+=a*(w-y); z=w-y; d[j]+=e*(a<0?y:z); e*=k; } };
    const HACE={ rosa:()=>ruido(6.1,'rosa'), pardo:()=>ruido(7.3,'pardo'), blanco:()=>ruido(3.7,'blanco'),
      // grava y tierra bajo la bota: muchos granos pequeños que se acomodan
      crujido:()=>Array.from({length:5},()=>pieza(.26,1,(d,n)=>{ for (let k=0;k<70;k++) { const t=Math.pow(az(),1.5)*.17, g=Math.pow(az(),2.2)*.34*(1-t/.2); golpe(d,Math.round((.004+t)*HZ),ent(1300,5200),ent(.0008,.0026),g); } let y=0; for (let i=0;i<n;i++) { const t=i/HZ, e=Math.min(1,t/.012)*Math.exp(-t/.055); y+=.42*((az()*2-1)-y); d[i]+=y*e*.30; } })),
      hojas:()=>Array.from({length:4},()=>pieza(.36,1,(d,n)=>{ let y=0, z=0, a=0; for (let i=0;i<n;i++) { const t=i/HZ; if (i%160===0) a=.35+.65*az(); const w=az()*2-1; y+=.55*(w-y); z+=.12*(y-z); d[i]=(y-z)*a*Math.min(1,t/.03)*Math.exp(-t/.085)*.55; } })),
      arena:()=>Array.from({length:4},()=>pieza(.34,1,(d,n)=>{ let y=0; for (let i=0;i<n;i++) { const t=i/HZ; y+=.17*((az()*2-1)-y); d[i]=y*Math.min(1,t/.035)*Math.exp(-t/.075)*.95; } })),
      duro:()=>Array.from({length:4},()=>pieza(.2,1,(d,n)=>{ golpe(d,0,ent(150,175),.012,.30); golpe(d,0,ent(320,380),.006,.16); chasca(d,0,.0035,.30,.25); let y=0; for (let i=0;i<n;i++) { const t=i/HZ; y+=.5*((az()*2-1)-y); d[i]+=y*Math.min(1,t/.02)*Math.exp(-t/.03)*.10; } })),
      tabla:()=>Array.from({length:3},()=>pieza(.34,1,(d)=>{ golpe(d,0,ent(118,132),.042,.42); golpe(d,0,ent(236,262),.022,.22); golpe(d,0,ent(520,610),.010,.10); chasca(d,0,.003,.18,.3); })),
      salpica:()=>Array.from({length:4},()=>pieza(.55,1,(d,n)=>{ let y=0, z=0; for (let i=0;i<n;i++) { const t=i/HZ, w=az()*2-1; y+=mez(.62,.22,Math.min(1,t/.3))*(w-y); z+=.06*(y-z); d[i]=(y-z)*Math.min(1,t/.018)*Math.exp(-t/.11)*.62; } for (let k=0;k<16;k++) { const i0=Math.round(ent(.03,.38)*HZ), f=ent(480,1500), m=Math.round(.022*HZ), g=ent(.03,.12); let fa=0; for (let i=0;i<m && i0+i<n;i++) { fa+=2*Math.PI*f*(1+i/m*.6)/HZ; d[i0+i]+=Math.sin(fa)*g*Math.sin(Math.PI*i/m); } } })),
      gotas:()=>pieza(5,2,(d)=>{ for (let k=0;k<900;k++) { const g=Math.pow(az(),3)*.30+.012; golpe(d,Math.floor(az()*d.length),ent(1800,6200),ent(.0009,.0032),g,true); } }),
      // un ciclo de motor diésel de cuatro cilindros, a 800 rpm, repetido con pequeñas diferencias
      motor:()=>{ const cil=[1,.86,.95,.80]; const g=[], n=Math.round(1.8*HZ); for (let k=0;k<48;k++) g.push([Math.round((k*.0375+ent(-.0004,.0004))*HZ+n)%n,cil[k%4]*ent(.90,1.08)]); return pieza(1.8,2,(d,m,can)=>{ for (const [i0,a] of g) { golpe(d,i0,58,.017,.42*a,true); golpe(d,i0,113+can*3,.011,.34*a,true); golpe(d,i0,205+can*7,.0070,.20*a,true); golpe(d,i0,415,.0036,.09*a,true); chasca(d,i0+20,.0022,.055*a,.35,true); } }); },
      // cuatro rotores de dos palas, casi a la misma vuelta: el batido lento que se oye en un dron real
      rotor:()=>{ const f=[186,189,191,194]; return pieza(1,2,(d,n,can)=>{ for (const q of f) for (let k=1;k<=16;k++) { const a=.105/Math.pow(k,1.05)*(1+.9*Math.exp(-Math.pow((q*k-1150)/420,2)))*(k%2?.82:1), p=az()*6.283, w=2*Math.PI*q*k/HZ, cw=Math.cos(w), sw=Math.sin(w); let s=a*Math.sin(p), u=a*Math.cos(p); for (let i=0;i<n;i++) { d[i]+=s; const s1=s*cw+u*sw; u=u*cw-s*sw; s=s1; } } let y=0; const r=new Float32Array(n+3200); for (let i=0;i<n+3200;i++) { y+=.45*((az()*2-1)-y); r[i]=y*(.7+.3*Math.sin(2*Math.PI*190*i/HZ))*.09; } cose(r,n,3200); for (let i=0;i<n;i++) d[i]+=r[i]; }); },
      ...Object.fromEntries([12,28,64].map(R=>['trinquete'+R,()=>pieza(1,1,(d)=>{ for (let k=0;k<R;k++) { const i0=Math.round(k/R*HZ), a=k%2?.8:1; golpe(d,i0,2850,.0013,.34*a,true); golpe(d,i0,4700,.0008,.20*a,true); } })])),
      eco:R=>{ const n=Math.round(1.1*R), b=nuevo(2,n,R); for (let k=0;k<2;k++) { const d=b.getChannelData(k); let y=0; for (let i=0;i<n;i++) { const t=i/R; y+=mez(.55,.12,Math.min(1,t/.7))*((az()*2-1)-y); d[i]=y*Math.exp(-t/.24)*(t<.018?0:1)*.5; } } return b; }
    };

    const PZ={}, da=(k,R)=>PZ[k+(R||'')]||(PZ[k+(R||'')]=HACE[k](R)); // cada pieza se calcula una sola vez
    let lista=false; function prepara() { if (lista || !window.AudioBuffer || !(window.AudioContext||window.webkitAudioContext)) return; lista=true; const cola=['rosa','pardo','blanco','rotor','duro','crujido','hojas','motor','arena','salpica','trinquete12','trinquete28','trinquete64','gotas','tabla'], espera=window.requestIdleCallback?f=>requestIdleCallback(f,{timeout:4000}):f=>setTimeout(f,120), sigue=()=>{ const k=cola.shift(); if (!k) return; try { da(k); } catch { return; } espera(sigue); }; espera(sigue); }

    // ---- mesa de mezclas: cada capa es un ruido en bucle con sus filtros y su nivel
    function monta(c) {
      const a={c,p:{},t:0,ola:.2,ave:1.2,grillo:[0,.21,.37],raf:{v:1,m:1,t:0},costa:{d:4000,pan:0},v:{},fase:null}, G=(v=0,a2)=>{ const g=c.createGain(); g.gain.value=v; if (a2) g.connect(a2); return g; }, F=(t,f,q,a2)=>{ const b=c.createBiquadFilter(); b.type=t; b.frequency.value=f; b.Q.value=q; if (a2) b.connect(a2); return b; };
      a.vol=G(VOL[estado],c.destination); const comp=c.createDynamicsCompressor(); comp.threshold.value=-16; comp.knee.value=14; comp.ratio.value=5; comp.attack.value=.005; comp.release.value=.22; comp.connect(a.vol); a.comp=comp; { const pa=F('highpass',78,.6,comp); a.mez=G(0,pa); } const S=G(.95,a.mez);
      a.usa=k=>da(k); a.rosa=da('rosa'); a.pardo=da('pardo'); a.blanco=da('blanco');
      const bucle=(b,sal,r=1)=>{ const s=c.createBufferSource(); s.buffer=b; s.loop=true; s.playbackRate.value=r; s.connect(sal); s.start(0,az()*b.duration*.9); return s; };
      const capa=(b,r,...fs)=>{ const g=G(0); let u=g; const l=fs.map(f=>F(...f)); for (let i=0;i<l.length;i++) if (i) l[i-1].connect(l[i]); if (l.length) l[l.length-1].connect(g); bucle(b,l[0]||u,r); g.connect(S); return {g:g.gain,f:l.map(x=>x.frequency),n:g}; };
      a.viento=capa(a.rosa,.92,['bandpass',420,.55]); a.vientoB=capa(a.pardo,1,['lowpass',150,.5]); a.silba=capa(a.rosa,1.07,['bandpass',1250,4.5]); a.hojas=capa(a.blanco,.97,['bandpass',4300,.55],['highpass',2100,.5]);
      a.marLP=F('lowpass',2500,.4); a.marG=G(0,S); a.marLP.connect(a.marG); a.fondoMar=G(0,a.marLP); { const f=F('lowpass',520,.4,a.fondoMar); bucle(a.rosa,f,.71); bucle(a.pardo,G(.30,f),.83); }
      a.lluvia=capa(a.blanco,1.03,['highpass',1100,.4],['lowpass',7200,.4]); a.lluviaB=capa(a.rosa,.8,['bandpass',480,.5]); a.gotasG=G(0,S);
      a.vivos=G(.9,S); const cv=c.createConvolver(); cv.buffer=da('eco',c.sampleRate); const hu=G(.30,S); cv.connect(hu); a.vivos.connect(cv); a.pasos=G(.62,S); a.grillos=G(0,S); a.gri=[[4350,-.55,.9],[4720,.6,.62],[3980,.12,.45]].map(([f,pan,g])=>{ const o=c.createOscillator(), e=G(0), p=c.createStereoPanner(); o.frequency.value=f; p.pan.value=pan; o.connect(e); e.connect(p); p.connect(a.grillos); o.start(); return {e:e.gain,g,per:ent(.44,.60)}; });
      a.rueda=capa(a.rosa,1,['bandpass',820,.55]); a.G=G; a.F=F; a.bucle=bucle; a.S=S; return a;
    }
    // las capas de máquinas se crean cuando hacen falta
    const maquina=(a,k)=>a.v[k]||(a.v[k]=(()=>{ const g=a.G(0,a.S), f=a.F('lowpass',k==='motor'?500:k==='rotor'?2600:9000,.5,g), s=a.bucle(a.usa(k),f); return {g:g.gain,f:f.frequency,r:s.playbackRate}; })());
    const pon=(p,v,t,tau=.12)=>{ if (Number.isFinite(v)) p.setTargetAtTime(v,t,tau); };
    const suena=(a,b,t,{r=1,g=1,pan=0,f=0,tipo='lowpass',q=.5,sal=a.pasos,ini=0,dur}={})=>{ const c=a.c, s=c.createBufferSource(), e=c.createGain(), p=c.createStereoPanner(); s.buffer=b; s.playbackRate.value=r; e.gain.value=g; p.pan.value=lim(pan,-1,1); if (f) { const x=a.F(tipo,f,q); s.connect(x); x.connect(e); } else s.connect(e); e.connect(p); p.connect(sal); s.start(t,ini,dur); return {s,e:e.gain}; };
    const una=l=>l[Math.floor(az()*l.length)];

    // ---- sucesos: olas, aves, grillos y pasos
    function ola(a,t,fz) { // sube, rompe y se retira
      const c=a.c, sube=ent(1.5,2.5), baja=ent(3.2,5), dur=sube+baja+.6, pan=ent(-.45,.45), s=c.createBufferSource(), f=a.F('lowpass',280,.3), e=c.createGain(), p=c.createStereoPanner(); s.buffer=a.rosa; s.loop=true; p.pan.setValueAtTime(pan,t); p.pan.linearRampToValueAtTime(-pan*.6,t+dur); f.frequency.setValueAtTime(280,t); f.frequency.exponentialRampToValueAtTime(700+1900*fz,t+sube); f.frequency.exponentialRampToValueAtTime(420,t+dur); e.gain.setValueAtTime(.0001,t); e.gain.exponentialRampToValueAtTime(.16*fz,t+sube*.62); e.gain.exponentialRampToValueAtTime(1.05*fz,t+sube); e.gain.exponentialRampToValueAtTime(.42*fz,t+sube+baja*.28); e.gain.exponentialRampToValueAtTime(.0008,t+dur); s.connect(f); f.connect(e); e.connect(p); p.connect(a.marLP); s.start(t,az()*5); s.stop(t+dur+.05);
      const w=c.createBufferSource(), h=a.F('bandpass',3300,.45), g=c.createGain(), t1=t+sube*.88; w.buffer=a.blanco; w.loop=true; h.frequency.setValueAtTime(2300,t1); h.frequency.linearRampToValueAtTime(4600,t1+baja*.8); g.gain.setValueAtTime(.0001,t1); g.gain.exponentialRampToValueAtTime(.20*fz,t1+.28); g.gain.exponentialRampToValueAtTime(.0004,t1+baja*.85); w.connect(h); h.connect(g); g.connect(p); w.start(t1,az()*3); w.stop(t1+baja*.86); return sube+baja;
    }
    // nota de un ave: tono que se desliza por varios puntos [t, Hz], con vibrato opcional
    function nota(a,t,dur,pts,g,pan,lej,{vib=0,prof=0,tim=0}={}) {
      const c=a.c, o=c.createOscillator(), e=c.createGain(), f=a.F('lowpass',mez(9500,3000,lej),.4), p=c.createStereoPanner(); p.pan.value=pan; o.frequency.setValueAtTime(pts[0][1],t); for (const [u,h] of pts.slice(1)) o.frequency.linearRampToValueAtTime(h,t+u*dur); if (vib) { const m=c.createOscillator(), mg=c.createGain(); m.frequency.value=vib; mg.gain.value=prof; m.connect(mg); mg.connect(o.frequency); m.start(t); m.stop(t+dur+.03); } e.gain.setValueAtTime(0,t); e.gain.linearRampToValueAtTime(g,t+Math.min(.012,dur*.25)); e.gain.setValueAtTime(g*.92,t+dur*.62); e.gain.linearRampToValueAtTime(0,t+dur); o.connect(e); if (tim) { const o2=c.createOscillator(), g2=c.createGain(); o2.frequency.setValueAtTime(pts[0][1]*2,t); for (const [u,h] of pts.slice(1)) o2.frequency.linearRampToValueAtTime(h*2,t+u*dur); g2.gain.value=tim; o2.connect(g2); g2.connect(e); o2.start(t); o2.stop(t+dur+.02); } e.connect(f); f.connect(p); p.connect(a.vivos); o.start(t); o.stop(t+dur+.03); return dur;
    }
    const AVES={
      canario(a,t,g,p,l) { const b=ent(4300,5000), n=4+Math.floor(az()*3); let u=t; for (let i=0;i<n;i++) { const d=mez(.135,.095,i/n); nota(a,u,d,[[0,b*1.14],[.5,b*.97],[1,b*1.05]],g,p,l); u+=d+mez(.065,.035,i/n); } nota(a,u,.09,[[0,b*1.05],[1,b*1.32]],g,p,l); nota(a,u+.13,.16,[[0,b*1.38],[.35,b*1.05],[1,b*.86]],g*1.05,p,l); },
      pinzon(a,t,g,p,l) { const b=ent(2700,3500), n=2+Math.floor(az()*3), z=ent(70,105); let u=t; for (let i=0;i<n;i++) { const d=ent(.11,.16); nota(a,u,d,[[0,b*1.22],[.3,b],[1,b*.86]],g*.85,p,l,{vib:z,prof:b*.085,tim:.16}); u+=d+ent(.05,.09); } },
      cucuve(a,t,g,p,l) { let u=t; const k=3+Math.floor(az()*3); for (let i=0;i<k;i++) { const b=ent(1900,3300), d=ent(.07,.15), r=az()<.5?1:2; for (let j=0;j<r;j++) { nota(a,u,d,az()<.5 ? [[0,b],[.5,b*1.35],[1,b*1.08]] : [[0,b*1.3],[1,b*.9]],g*.8,p,l,{tim:.10}); u+=d+.045; } u+=ent(.05,.16); } },
      paloma(a,t,g,p,l) { const b=ent(430,500); nota(a,t,.42,[[0,b*.92],[.4,b*1.06],[1,b]],g*.8,p,l,{vib:15,prof:9}); nota(a,t+.60,.30,[[0,b],[1,b*.95]],g*.62,p,l); nota(a,t+.98,.30,[[0,b],[1,b*.94]],g*.5,p,l); }
    };
    const PISADA={asfalto:'duro',adoquín:'duro',hormigón:'duro',lastre:'crujido',tierra:'crujido',roca:'crujido',arena:'arena',madera:'tabla','Lava y roca':'crujido',Arena:'arena','Bosque húmedo':'hojas',Matorral:'hojas',Pasto:'hojas',Cultivos:'hojas',Manglar:'hojas','Zona construida':'crujido'};
    function pisa(a,t,e,izq) {
      const cor=esc(2.2,3.2,Math.abs(e.v)), g=mez(.34,.62,cor)*ent(.82,1.1)*(e.ojos?1.12:1), pan=izq?-.12:.12; if (e.hondo>.04) { suena(a,una(a.usa('salpica')),t,{g:g*lim(.5+e.hondo*1.4,.5,1.25),r:ent(.86,1.12),pan}); return; } const k=PISADA[e.suelo]||'crujido', b=una(a.usa(k)); suena(a,b,t,{g:g*({duro:.85,hojas:.62,arena:.72,tabla:.9}[k]||.78),r:ent(.90,1.10)*(cor?1.06:1),pan});
      if (k!=='duro' && k!=='tabla') suena(a,una(a.usa('duro')),t,{g:g*.42,r:.62,pan,f:260}); if (k!=='arena') suena(a,b,t+mez(.085,.05,cor),{g:g*.17,r:ent(1.2,1.4),pan,f:2600,tipo:'highpass'}); // punta del pie
    }

    // ---- cada cuadro: los sucesos se miran siempre; los niveles, doce veces por segundo
    // e: {modo, paso, v, vy, ac, h, viento, lluvia, noche, hora, veg, suelo, costa:{d,pan,mar}, hondo, fase, dir, ojos, pedalea}
    function mezcla(a,e,dt,t) {
      if (e.modo==='calle' && e.paso==='pie' && e.v>.12 && e.fase!==undefined) { const p=a.fase; if (p!==null) { if (p>.75 && e.fase<.25) pisa(a,t+.01,e,true); else if (p<.5 && e.fase>=.5) pisa(a,t+.01,e,false); } a.fase=e.fase; } else a.fase=null;
      a.t+=dt; if (a.t<.08) return; const d=a.t; a.t=0; const dia=1-e.noche, alto=e.modo==='dron'?e.h:0, W=e.viento*(1+.40*Math.log10(1+alto/12)), propio=Math.abs(e.v)*3.6*(e.modo==='dron'?.12:e.paso==='pie'?.1:.42), x=lim(Math.hypot(W,propio)/44,0,1.25);
      const R=a.raf; R.t-=d; if (R.t<0) { R.t=ent(1.2,4.5); R.m=ent(.62,1.38); } R.v+=(R.m-R.v)*(1-Math.exp(-d/.9)); const g=R.v, abr=e.modo==='calle' && [.0,.35,.15,0,.05,0,0,.2,.25,0][e.veg||0]||0, y=x*(1-abr);
      const kd=e.modo==='dron'?.62:1; pon(a.viento.g,.50*kd*Math.pow(y,1.15)*g,t,.35); pon(a.viento.f[0],330+260*y*g,t,.4); pon(a.vientoB.g,.20*kd*Math.pow(y,1.35)*g*g,t,.4); pon(a.silba.g,.16*Math.pow(y,1.8)*Math.max(0,g-.85),t,.5); pon(a.silba.f[0],900+520*g*y,t,.5); pon(a.hojas.g,([.02,1,.75,.35,.45,.03,0,.22,.8,0][e.veg||0])*.16*Math.pow(lim(e.viento/30,0,1.4),1.1)*g*Math.exp(-alto/70),t,.4);
      // mar: el oleaje se oye según la distancia a la orilla; de lejos solo queda el rumor grave
      const C=a.costa; C.d+=(Math.min(6000,e.costa.d)-C.d)*(1-Math.exp(-d/.7)); C.pan+=(e.costa.pan-C.pan)*(1-Math.exp(-d/.5)); const dm=Math.hypot(C.d,alto*1.1), cer=1/(1+Math.pow(dm/95,1.25)); pon(a.marG.gain,.60*cer,t,.3); pon(a.marLP.frequency,mez(420,8200,Math.exp(-dm/260)),t,.3); pon(a.fondoMar.gain,e.costa.mar?.62:.45,t,.6); a.ola-=d; if (a.ola<0) { if (cer>.02) a.ola=ola(a,t+.05,ent(.45,1)*(e.costa.mar && C.d>120?.45:.85))*ent(.50,.86); else a.ola=1; }
      // lluvia
      const ll=lim(e.lluvia,0,1); pon(a.lluvia.g,.155*Math.pow(ll,.8),t,.8); pon(a.lluviaB.g,.19*ll*ll,t,.8); if (ll>.02 && !a.got) a.got=a.bucle(a.usa('gotas'),a.gotasG); pon(a.gotasG.gain,.34*Math.pow(ll,.6),t,.8);
      // aves de día y grillos de noche
      const H=e.hora, alba=1+1.1*Math.exp(-Math.pow((H-6.6)/1.3,2))+.5*Math.exp(-Math.pow((H-17)/1.2,2))-.35*Math.exp(-Math.pow((H-13)/1.8,2)), hab=e.costa.mar ? 0 : [.25,1,.85,.6,.65,.16,.18,.6,.85,.35][e.veg||0], act=hab*alba*Math.pow(dia,1.5)*(1-.85*ll)*Math.exp(-alto/55)*(1-.5*lim(x-.6,0,1)); a.ave-=d*act; if (a.ave<0 && act>.03) { a.ave=-Math.log(1-az()*.98)*2.3+.5; const l=Math.pow(az(),.7), p=ent(-.85,.85), k=e.veg===1?['canario','pinzon','canario','cucuve','paloma']:e.veg===7||e.veg===2?['canario','pinzon','cucuve','pinzon']:['pinzon','canario','cucuve']; AVES[una(k)](a,t+.05,mez(.080,.015,l)*Math.exp(-alto/90),p,l); if (az()<.45) AVES.canario(a,t+ent(1,2.4),.012,-p,.95); }
      const gr=(e.costa.mar?0:1)*[.25,1,.85,.95,.9,.12,.12,.45,.5,.5][e.veg||0]*esc(.35,.8,e.noche)*(1-.8*ll)*Math.exp(-alto/45); pon(a.grillos.gain,.036*gr,t,.6); if (gr>.02) a.gri.forEach((q,i)=>{ a.grillo[i]=Math.max(a.grillo[i],t); while (a.grillo[i]<t+.25) { let u=a.grillo[i]; for (let k=0;k<4;k++) { q.e.setValueAtTime(0,u); q.e.linearRampToValueAtTime(q.g,u+.004); q.e.setValueAtTime(q.g,u+.013); q.e.linearRampToValueAtTime(0,u+.019); u+=.030; } a.grillo[i]+=q.per*ent(.94,1.06); } });
      // máquinas
      const v=Math.abs(e.v), rued=e.modo==='calle' && e.paso!=='pie', aspero={asfalto:.45,adoquín:.8,hormigón:.5}[e.suelo]??1; pon(a.rueda.g,rued ? (e.paso==='auto'?.36*Math.pow(v/11,1.25):.26*Math.pow(v/5,1.2))*aspero*(e.hondo>.05?1.8:1) : 0,t,.12); pon(a.rueda.f[0],(e.paso==='auto'?430:820)*(e.hondo>.05?2.4:1)+v*22,t,.2);
      if (e.modo==='calle' && e.paso==='auto' || a.v.motor) { const m=maquina(a,'motor'), on=e.modo==='calle' && e.paso==='auto', q=a.cam||(a.cam={m:0,r:850}), RA=[430,262,178,132,104]; const s=v*RA[q.m]; if (s>2650 && q.m<4) q.m++; else if (q.m && v*RA[q.m]<1250) q.m--; const tira=lim((e.ac||0)/2.4,-.4,1), r=Math.max(820,v*RA[q.m])+Math.max(0,tira)*220; q.r+=(r-q.r)*(1-Math.exp(-d/.22)); pon(m.r,q.r/800,t,.08); pon(m.f,300+lim(q.r-800,0,2400)*.42+900*Math.max(0,tira),t,.15); pon(m.g,on ? .125+.085*lim((q.r-800)/1800,0,1)+.12*Math.max(0,tira) : 0,t,on?.15:.3); }
      if (e.modo==='calle' && e.paso==='bici' || a.v.trinquete12) { const on=e.modo==='calle' && e.paso==='bici', q=v*10.7, cu=q<18?12:q<42?28:64; for (const R of [12,28,64]) { const m=maquina(a,'trinquete'+R); pon(m.r,lim(q/R,.3,2),t,.05); pon(m.g,on && v>.4 && R===cu ? (e.pedalea?.010:.075) : 0,t,.05); } }
      if (e.modo==='dron' || a.v.rotor) { const on=e.modo==='dron', m=maquina(a,'rotor'), pot=lim(.42+lim(e.vy/9,-.35,.5)+Math.pow(v/60,.8)*.42+x*.05,.1,1.3); pon(m.r,mez(.90,1.26,pot)*(1+(g-1)*.012),t,.22); pon(m.f,1200+2300*pot,t,.3); pon(m.g,on ? mez(.055,.125,pot) : 0,t,.3); }
    }

    // ---- encendido: el navegador solo deja sonar después de que la persona toque algo
    function crea() { if (ctx) return true; if (roto) return false; const K=window.AudioContext||window.webkitAudioContext; if (!K) { roto=true; return false; } try { ctx=new K({latencyHint:'interactive'}); A=monta(ctx); } catch (e) { console.warn('Sin sonido:',e.message); roto=true; ctx?.close?.().catch(()=>{}); ctx=null; A=null; return false; } return true; }
    function fuera(s=.35) { if (!A || calla) return; const t=ctx.currentTime; A.mez.gain.cancelScheduledValues(t); A.mez.gain.setTargetAtTime(0,t,s); calla=setTimeout(()=>{ calla=-1; ctx.suspend().catch(()=>{}); },s*5000); }
    function paso(e,dt) { visto=performance.now(); if (estado===2 && !A) return; if (!e) { fuera(); return; } if (!crea()) return; if (ctx.state!=='running') { if (calla===-1 || calla===0) ctx.resume().catch(()=>{}); if (ctx.state!=='running') { ultimo=0; if (calla===-1) calla=0; return; } } if (calla) { clearTimeout(calla); calla=0; ultimo=0; } const t=ctx.currentTime; if (!ultimo) { ultimo=1; A.mez.gain.cancelScheduledValues(t); A.mez.gain.setTargetAtTime(1,t,.5); } if (!vig) vig=setInterval(()=>{ if (performance.now()-visto>700) { fuera(.15); clearInterval(vig); vig=0; } },300); if (estado===2) return; mezcla(A,e,Math.min(dt,.1),t); }
    function cambia(n) { estado=n??(estado+1)%3; try { localStorage.setItem('sat-sonido',estado); } catch {} if (A) A.vol.gain.setTargetAtTime(VOL[estado],ctx.currentTime,.12); return estado; }
    // pista para el video grabado: sale antes del volumen, así el video suena normal aunque aquí esté bajo
    function pista() { if (!A || estado===2 || ctx.state!=='running' || !ctx.createMediaStreamDestination) return null; if (!A.graba) { A.graba=ctx.createMediaStreamDestination(); A.comp.connect(A.graba); } const t=A.graba.stream.getAudioTracks()[0]; return t ? t.clone() : null; }
    // prueba sin altavoces: la misma mezcla, calculada de una vez
    async function ensaya(fn,seg=12,rate=44100) { const c=new OfflineAudioContext(2,seg*rate,rate), e0=estado; estado=0; const a=monta(c); estado=e0; a.mez.gain.value=1; for (let t=0;t<seg;t+=1/30) mezcla(a,fn(t),1/30,t); return c.startRendering(); }
    return {paso,cambia,pista,ensaya,prepara,piezas:PZ,hace:HACE,get estado(){ return estado; },get ctx(){ return ctx; },get mesa(){ return A; }};
  })();

  // ================================================================ dron y vista de terreno
  // Una sola cámara libre con dos conductas: el dron vuela despacio con inercia; la vista de terreno camina a 1,65 m por las vías.
  const VUELO=(()=>{
    const G=Math.PI/180, lim=(v,a,b)=>Math.min(b,Math.max(a,v)), mez=(a,b,t)=>a+(b-a)*t, suave=t=>t*t*(3-2*t), giro=a=>((a%360)+540)%360-180, baja=(dt,tau)=>1-Math.exp(-dt/tau), escalon=(a,b,x)=>suave(lim((x-a)/(b-a),0,1));
    const capa=$('vCapa'), hud=$('vHud'), V=REAL.V, lienzo=renderer.domElement, dec=(v,n=0)=>v.toLocaleString('es-EC',{minimumFractionDigits:n,maximumFractionDigits:n}), metros=m=>m<995 ? dec(Math.round(m/(m<100?1:10))*(m<100?1:10))+' m' : dec(m/1000,m<9950?1:0)+' km';
    const sue=(x,z)=>Math.max(0,ground(x,z))*exaggeration, LUG=atlas.real?.lugares||[];
    let modo='mapa', near=.0009, viaje=null, antes=null, tPrev=0, tHud=0, tMini=0, tLugar=0;
    const C={x:0,y:0,z:0,yaw:0,pit:0,rol:0,fov:58}; // km y grados; 0° mira al norte
    const ALTO=2000, MARCHAS=[10,30,80,180], guarda1=(k,v)=>{ try { localStorage.setItem('sat-'+k,v); } catch {} }, lee1=k=>{ try { return localStorage.getItem('sat-'+k); } catch { return null; } };
    const D={vx:0,vz:0,vg:0,vy:0,h:45,yo:0,auto:null,tercera:false,vel:30,facil:lee1('mandos')!=='experto',rastro:[]}, S={paso:'pie',ojos:1.65,v:0,meta:null,recorre:false,y:0,giroA:null,tramo:null,vg:0,rum:0,dir:0,gr:0,ac:0,tercera:true,zoom:1,zoomF:1,pitA:-9,brazo:undefined,hondo:0,toque:9}, PASO={pie:[1.6,'A pie'],bici:[5,'En bicicleta'],auto:[11,'En camioneta']}, PIT={pie:-9,bici:-9,auto:-10};

    // ---- calles y edificios en cuadrículas de 64 m
    const CEL=64, calles=new Map(), casas=new Map(), clave=(i,j)=>i*100003+j; let TR=null, conCasas=false;
    function tramos() {
      if (TR) return TR; const R=atlas.real;
      if (REAL.vias) TR=REAL.vias.tramos.map(t=>({q:t.q||new Float32Array(0),t:t.t,s:t.s,a:t.a,n:t.n}));
      else { const NV=R.vias.nombres; let k=0; TR=[]; atlas.geometry[2].groups.forEach((b,i)=>b.shapes.forEach((p,j)=>TR.push({q:Float32Array.from(p),t:R.vias.tipos[i],s:R.vias.tramos[i][j*3],a:R.vias.tramos[i][j*3+1]/10,n:NV.nombres[NV.de[k++]]||''}))); }
      TR.forEach(({q},k)=>{ for (let i=2;i<q.length;i+=2) { const i0=Math.floor(Math.min(q[i-2],q[i])/CEL), i1=Math.floor(Math.max(q[i-2],q[i])/CEL), j0=Math.floor(Math.min(q[i-1],q[i+1])/CEL), j1=Math.floor(Math.max(q[i-1],q[i+1])/CEL); for (let j=j0;j<=j1;j++) for (let c=i0;c<=i1;c++) { const id=clave(c,j); let l=calles.get(id); if (!l) calles.set(id,l=[]); l.push(k,i); } } });
      return TR;
    }
    // recorre los segmentos de vía a menos de R metros
    function porCalles(x,z,R,fn) { const T0=tramos(), i0=Math.floor((x-R)/CEL), i1=Math.floor((x+R)/CEL), j0=Math.floor((z-R)/CEL), j1=Math.floor((z+R)/CEL); for (let j=j0;j<=j1;j++) for (let c=i0;c<=i1;c++) { const l=calles.get(clave(c,j)); if (l) for (let n=0;n<l.length;n+=2) { const t=T0[l[n]], i=l[n+1], q=t.q, ax=q[i-2], az=q[i-1], dx=q[i]-ax, dz=q[i+1]-az, L=Math.hypot(dx,dz)||1e-6, f=lim(((x-ax)*dx+(z-az)*dz)/(L*L),0,1), px=ax+dx*f, pz=az+dz*f, d=Math.hypot(x-px,z-pz); if (d<=R) fn(t,d,px,pz,dx/L,dz/L,i,f,l[n]); } } }
    function via(x,z,R) { let b=null, m=1e9; porCalles(x,z,R,(t,d,px,pz,tx,tz,i,f,k)=>{ const c=d-(t.t<6||t.t===8?.6:0); if (c<m) { m=c; b={t,d,x:px,z:pz,tx,tz,i,f,k}; } }); return b; }
    function casasYa() { if (conCasas || !REAL.edis) return; REAL.edificiosYa(); if (!REAL.edis.length) return; conCasas=true; for (const e of REAL.edis) { let a=1e9,b=1e9,c=-1e9,d=-1e9; for (const [x,z] of e.p) { a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); } e.b=[a,b,c,d]; for (let j=Math.floor((b-4)/CEL);j<=Math.floor((d+4)/CEL);j++) for (let i=Math.floor((a-4)/CEL);i<=Math.floor((c+4)/CEL);i++) { const id=clave(i,j); let l=casas.get(id); if (!l) casas.set(id,l=[]); l.push(e); } } }
    function casaEn(x,z,m=0) { const l=REAL.opciones?.edificios && casas.get(clave(Math.floor(x/CEL),Math.floor(z/CEL))); if (!l) return null; for (const e of l) { const [a,b,c,d]=e.b; if (x<a-m||x>c+m||z<b-m||z>d+m) continue; let den=false, dm=1e9; const p=e.p; for (let i=0,j=p.length-1;i<p.length;j=i++) { const [ax,az]=p[i], [bx,bz]=p[j]; if ((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax) den=!den; if (m) { const dx=bx-ax, dz=bz-az, f=lim(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1),0,1); dm=Math.min(dm,Math.hypot(x-ax-dx*f,z-az-dz*f)); } } if (den || dm<m) return e; } return null; }
    // ---- sólidos: todo lo construido ocupa su volumen. Cada uno es un prisma (planta y alturas sobre su base, en m) o un cilindro.
    // choca() dice hacia dónde y cuánto hay que apartarse; suelo() da la superficie más alta que se puede pisar; rayo() lo primero que toca una línea
    const SOL=(()=>{
      const CS=16, celS=new Map(), partesDe=new Set(), kc=(i,j)=>i*131071+j; let base=false, sello=0; const INF=REAL.INF, on=()=>base && (REAL.activo || SOL.siempre) && REAL.opciones?.edificios!==false; // en el mapa plano no se ven, así que tampoco estorban
      function mete(s) { s.tp=s.e ? INF.t[s.e.i] : s.o ? s.o.t : -1; if (!s.b) { if (s.c) { const r=Math.max(s.r,s.r1||0); s.b=[s.c[0]-r,s.c[1]-r,s.c[0]+r,s.c[1]+r]; } else { let a=1e9,b=1e9,c=-1e9,d=-1e9; for (const [x,z] of s.p) { a=Math.min(a,x); b=Math.min(b,z); c=Math.max(c,x); d=Math.max(d,z); } s.b=[a,b,c,d]; } } const m=s.e&&!s.parte?.7:.05; for (let j=Math.floor((s.b[1]-m)/CS);j<=Math.floor((s.b[3]+m)/CS);j++) for (let i=Math.floor((s.b[0]-m)/CS);i<=Math.floor((s.b[2]+m)/CS);i++) { const k=kc(i,j); let l=celS.get(k); if (!l) celS.set(k,l=[]); l.push(s); } return s; }
      function prepara() {
        if (base || !INF) return; REAL.edificiosYa(); REAL.obrasYa(); if (!REAL.edis.length) return; base=true;
        for (const e of REAL.edis) { mete({y:e.y,h0:e.abierta?e.al-.62:-60,h1:e.h+(e.ant||0),p:e.p,b:e.b,e,borde:e.ant?{w:.15,h:e.ant}:null}); if (e.pies) for (const c of e.pies) mete({y:e.y,h0:-60,h1:e.al-.4,c,r:.23,fino:1,e,parte:1}); }
        for (const b of INF.ob) for (const s of b.sol||[]) { s.o=b; if (s.y===undefined) s.y=b.y0||0; mete(s); }
        for (const b of INF.ob) if ((b.k||b.t)===39) { const p=b.p ? Array.from({length:b.p.length/2},(_,i)=>[b.p[i*2],b.p[i*2+1]]) : Array.from({length:32},(_,i)=>[b.c[0]+Math.cos(i/16*Math.PI)*(b.r||4),b.c[1]+Math.sin(i/16*Math.PI)*(b.r||4)]), X=p.map(q=>q[0]), Z=p.map(q=>q[1]); lag.push({p,o:b,y:0,h0:0,h1:0,fino:1,b:[Math.min(...X),Math.min(...Z),Math.max(...X),Math.max(...Z)]}); }
        const P=REAL.vias.postes; for (let i=0;i<P.length;i+=4) mete({y:P[i+1],h0:-2,h1:8.2,c:[P[i]*1000,P[i+2]*1000],r:.13,fino:1});
      }
      // reservorios y lagunas: se entra caminando desde la orilla y el agua llega hasta la cintura
      const lag=[]; let lagD=0, lagN=0; function laguna(x,z,g=piso(x/1000,z/1000)*1000) { lagD=0; if (on()) for (const l of lag) if (x>l.b[0] && x<l.b[2] && z>l.b[1] && z<l.b[3] && INF.pal[l.o.t*4+3] && dentro(l.p,x,z)) { lagN=(l.o.nivel||0)*1000*exaggeration+.12; if (g>=lagN-.02) return null; lagD=Math.min(1.05,-lado(l.p,x,z).d*.42); return l; } return null; }
      const hondura=(x,z)=>laguna(x,z) ? lagD : 0;
      // balcones, gradas, surtidores y demás piezas entran al acercarse, por celdas de 96 m
      function asegura(x,z) { const CD=REAL.DET.CD, I=Math.floor(x/CD), J=Math.floor(z/CD); for (let j=J-1;j<=J+1;j++) for (let i=I-1;i<=I+1;i++) { const k=i*65537+j; if (partesDe.has(k)) continue; partesDe.add(k); for (const e of REAL.DET.celda(k)) for (const q of REAL.DET.partes(e)) if (q.s) { const px=-q.ez, pz=q.ex; mete({y:e.y,h0:q.h0,h1:q.h1+(q.borde||0),tope:q.h1,p:[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[q.x+q.ex*q.a*a+px*q.b*b,q.z+q.ez*q.a*a+pz*q.b*b]),e,parte:q.t,borde:q.borde?{w:.05,h:q.borde}:null,paso:q.t==='grada'?.5:undefined}); } } }
      const cerca=(x,z,m,fn)=>{ sello++; const i1=Math.floor((x+m)/CS), j1=Math.floor((z+m)/CS); for (let j=Math.floor((z-m)/CS);j<=j1;j++) for (let i=Math.floor((x-m)/CS);i<=i1;i++) { const l=celS.get(kc(i,j)); if (l) for (const s of l) if (s.v!==sello) { s.v=sello; if (s.tp>=0 && !INF.pal[s.tp*4+3]) continue; if (x>=s.b[0]-m && x<=s.b[2]+m && z>=s.b[1]-m && z<=s.b[3]+m) fn(s); } } if (REAL.troncos) for (const s of REAL.troncos(x/1000,z/1000)) if (x>=s.b[0]-m && x<=s.b[2]+m && z>=s.b[1]-m && z<=s.b[3]+m) fn(s); };
      const piso0=s=>s.y*1000*exaggeration, cubierta=(s,x,z)=>s.tope!==undefined ? s.tope : s.e&&!s.parte ? s.e.techo(x,z) : s.techo ? s.techo(x,z) : s.h1;
      const dentro=(p,x,z)=>{ let r=false; for (let i=0,j=p.length-1;i<p.length;j=i++) { const a=p[i], b=p[j]; if ((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0]) r=!r; } return r; };
      // punto del contorno más próximo: d negativa adentro; n apunta siempre hacia afuera
      const L0={d:0,nx:0,nz:0,px:0,pz:0}; function lado(p,x,z) { let m=1e18, bx=0, bz=0, ex=0, ez=1, den=false; for (let i=0,j=p.length-1;i<p.length;j=i++) { const a=p[j], b=p[i], dx=b[0]-a[0], dz=b[1]-a[1], l2=dx*dx+dz*dz||1e-9, f=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/l2)), qx=a[0]+dx*f, qz=a[1]+dz*f, d=(x-qx)*(x-qx)+(z-qz)*(z-qz); if (d<m) { m=d; bx=qx; bz=qz; const l=Math.sqrt(l2); ex=-dz/l; ez=dx/l; } if ((b[1]>z)!==(a[1]>z) && x<(a[0]-b[0])*(z-b[1])/(a[1]-b[1])+b[0]) den=!den; } m=Math.sqrt(m); L0.px=bx; L0.pz=bz; if (m<1e-4) { L0.nx=ex; L0.nz=ez; } else { const s=den?-1:1; L0.nx=(x-bx)/m*s; L0.nz=(z-bz)/m*s; } L0.d=den?-m:m; return L0; }
      function choca(s,x,z,r,y0,alto,paso) {
        const B=piso0(s), ps=Math.max(paso,paso>.2&&s.paso||0); if (y0+alto<=B+s.h0+.02) return null;
        if (s.c) { const dx=x-s.c[0], dz=z-s.c[1], l=Math.hypot(dx,dz), R=s.r1===undefined ? s.r : s.r+(s.r1-s.r)*Math.max(0,Math.min(1,(y0-B)/s.h1)); if (l>=R+r || y0>=B+s.h1-ps) return null; return {nx:l>1e-5?dx/l:1,nz:l>1e-5?dz/l:0,k:R+r-l,top:B+s.h1,d:l-R}; }
        if (y0>=B+s.h1-Math.min(ps,.02)) return null; const q=lado(s.p,x,z), d=q.d, nx=q.nx, nz=q.nz; if (d>=r) return null;
        if (s.pozo) { const w=lado(s.pozo.p,x,z), H=B+s.h1; if (w.d<0) { if (H<=y0+paso || -w.d>=r) return null; return {nx:-w.nx,nz:-w.nz,k:r+w.d,top:H,d:-w.d,pozo:true}; } return H<=y0+ps ? null : {nx,nz,k:r-d,top:H,d}; }
        const bo=s.borde, px=d>0?q.px-nx*.06:x, pz=d>0?q.pz-nz*.06:z; let T=B+cubierta(s,px,pz); if (bo) { if (d>-bo.w) T+=bo.h; else if (T<=y0+ps && -d<bo.w+r && T+bo.h>y0+paso) return {nx:-nx,nz:-nz,k:r+d+bo.w,top:T+bo.h,d:-d-bo.w,borde:true}; } if (T<=y0+ps) return null; return {nx,nz,k:r-d,top:T,d}; }
      // avanza en tramos cortos y, en cada uno, sale de lo que toca: el resultado resbala por las paredes
      function mueve(x,z,dx,dz,y0,r,alto,paso) { let c=null; if (!on()) return {x:x+dx,z:z+dz,c}; const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.10)); for (let i=0;i<n;i++) { const x0=x, z0=z; x+=dx/n; z+=dz/n; let b=null; for (let j=0;j<5;j++) { b=null; cerca(x,z,r+.02,s=>{ const q=choca(s,x,z,r,y0,alto,paso); if (q && (!b||q.k>b.k)) { b=q; b.s=s; } }); if (!b || b.k<1e-4) { b=null; break; } x+=b.nx*(b.k+1e-4); z+=b.nz*(b.k+1e-4); c=b; } if (b && b.k>.03) { x=x0; z=z0; c={...b,preso:true}; break; } } return {x,z,c}; }
      // cuánto se mete un cuerpo en lo que lo rodea, y el sitio libre más cercano donde cabe
      function aprieta(x,z,y0,r,alto,paso) { let k=0; if (on()) cerca(x,z,r+.02,s=>{ const q=choca(s,x,z,r,y0,alto,paso); if (q) k=Math.max(k,q.k); }); return k; }
      function libre(x,z,r,alto,paso,R=40,vale=()=>true) { for (let d=0;d<=R;d+=.55) { const n=d?Math.max(6,Math.ceil(d*6.283/.9)):1; for (let i=0;i<n;i++) { const a=i/n*6.283, X=x+Math.cos(a)*d, Z=z+Math.sin(a)*d; if (!vale(X,Z)) continue; const y=piso(X/1000,Z/1000)*1000; if (aprieta(X,Z,y,r,alto,paso)<.01) return [X,Z]; } } return [x,z]; }
      // superficie que se pisa: el terreno, la calle o la cubierta más alta que quede al alcance del pie
      const huella=s=>{ const e=s.e; if (!e || s.parte) return s.p; if (e.pA===undefined) e.pA=e.vuelo>.05 ? REAL.DET.contorno(e,REAL.DET.sale(e)) : e.p; return e.pA; };
      function suelo(x,z,y0,paso,g0=piso(x/1000,z/1000)*1000) { let y=g0, sobre=null, pozo=null; if (on()) cerca(x,z,.7,s=>{ const B=piso0(s); let t; if (s.c) { const l=Math.hypot(x-s.c[0],z-s.c[1]); if (l>(s.r1??s.r)+.12) return; t=B+s.h1+(s.domo?s.domo(l):0); } else { if (!dentro(huella(s),x,z)) return; if (s.pozo && dentro(s.pozo.p,x,z)) { if (B+s.pozo.h<=y0+paso) pozo=s; return; } t=B+cubierta(s,x,z); if (s.borde && lado(s.p,x,z).d>-s.borde.w) t+=s.borde.h; } if (t>y && t<=y0+Math.max(paso,s.paso||0)) { y=t; sobre=s; } }); if (pozo && !sobre) { y=piso0(pozo)+pozo.pozo.h; return {y,s:pozo,agua:piso0(pozo)+pozo.pozo.agua}; } if (!sobre) { const l=laguna(x,z,g0); if (l) return {y:Math.max(lagN-1.3,Math.min(g0,lagN-lagD)),s:l,agua:lagN}; } return {y,s:sobre}; }
      // techo bajo el que se está: la cara inferior más próxima sobre la cabeza
      function encima(x,z,y,m=.05) { let t=1e9; if (on()) cerca(x,z,m,s=>{ const b=piso0(s)+s.h0; if (b<y || b>=t || s.c&&s.fino) return; if (s.c ? Math.hypot(x-s.c[0],z-s.c[1])<s.r+m : lado(s.p,x,z).d<m) t=b; }); return t; }
      function cima(x,z,m=0) { let t=-1e9; if (on()) cerca(x,z,m+.01,s=>{ if (s.fino) return; if (s.c ? Math.hypot(x-s.c[0],z-s.c[1])<Math.max(s.r,m) : m>0 ? lado(s.p,x,z).d<m : dentro(s.p,x,z)) t=Math.max(t,piso0(s)+s.h1+(s.domo?s.domo(Math.hypot(x-s.c[0],z-s.c[1])):0)); }); return t; }
      // lo que hay enfrente al alcance de la mano y se puede trepar
      function pared(x,z,ux,uz,y0,R) { let b=null; if (on()) cerca(x,z,R,s=>{ if (s.fino) return; const q=choca(s,x,z,R,y0,1.7,.45); if (!q) return; const f=-(q.nx*ux+q.nz*uz); if (f<.2) return; const v=Math.max(0,q.d)-f*.35; if (!b||v<b.v) { b=q; b.s=s; b.v=v; } }); return b; }
      // primer sólido que corta una línea; el prisma se resuelve por los cruces con su contorno
      function rayo(ox,oy,oz,dx,dy,dz,max) {
        if (!on()) return null; let mejor=null, tm=max; const h=Math.hypot(dx,dz), prueba=s=>{ if (s.fino && s.c || s.pozo && dentro(s.pozo.p,ox,oz)) return; const B=piso0(s), arr=B+s.h1, aba=B+s.h0, T=[]; if (s.c) { const fx=ox-s.c[0], fz=oz-s.c[1], a=dx*dx+dz*dz, b=fx*dx+fz*dz, c=fx*fx+fz*fz-s.r*s.r, D=b*b-a*c; if (D<=0||a<1e-12) { if (c<0) T.push(0,max); } else { const q=Math.sqrt(D); T.push((-b-q)/a,(-b+q)/a); } } else { const p=s.p; for (let i=0,j=p.length-1;i<p.length;j=i++) { const a=p[j], b=p[i], ex=b[0]-a[0], ez=b[1]-a[1], D=dx*ez-dz*ex; if (Math.abs(D)<1e-12) continue; const wx=a[0]-ox, wz=a[1]-oz, t=(wx*ez-wz*ex)/D, u=(wx*dz-wz*dx)/D; if (u>=0 && u<1) T.push(t); } if (dentro(p,ox,oz)) T.push(0,-1e-9); if (h<1e-9 && T.length) T.push(max); T.sort((a,b)=>a-b); }
          for (let i=0;i+1<T.length;i++) { const a=Math.max(0,T[i]), b=Math.min(tm,T[i+1]); if (b<=a+1e-7) continue; const xm=ox+dx*(a+b)/2, zm=oz+dz*(a+b)/2; if (!s.c && !dentro(s.p,xm,zm)) continue; const alto=t=>{ const x=ox+dx*t, z=oz+dz*t; return B+(s.c?s.h1+(s.domo?s.domo(Math.hypot(x-s.c[0],z-s.c[1])):0):cubierta(s,x,z)+(s.borde&&t<=a+1e-6?s.borde.h:0)); }, ya=oy+dy*a; if (ya<=alto(a) && ya>=aba) { if (a<tm) { tm=a; mejor={t:a,s,techo:false}; } break; } if (dy===0) continue; if (ya<aba) { const t=(aba-oy)/dy; if (dy>0 && t<b && t<tm) { tm=t; mejor={t,s,techo:false}; } continue; } let p=a; for (let k=1;k<=14;k++) { const t=a+(b-a)*k/14; if (oy+dy*t<=alto(t)) { let l=p, r=t; for (let j=0;j<16;j++) { const m=(l+r)/2; if (oy+dy*m<=alto(m)) r=m; else l=m; } if (r<tm) { tm=r; mejor={t:r,s,techo:true}; } break; } p=t; } if (mejor && mejor.s===s) break; } };
        sello++; const visto=l=>{ for (const s of l) if (s.v!==sello) { s.v=sello; if (s.tp<0 || INF.pal[s.tp*4+3]) prueba(s); } }; let i=Math.floor(ox/CS), j=Math.floor(oz/CS); const si=dx>0?1:-1, sj=dz>0?1:-1, tdx=Math.abs(dx)<1e-12?1e18:CS/Math.abs(dx), tdz=Math.abs(dz)<1e-12?1e18:CS/Math.abs(dz); let tx=Math.abs(dx)<1e-12?1e18:((i+(dx>0?1:0))*CS-ox)/dx, tz=Math.abs(dz)<1e-12?1e18:((j+(dz>0?1:0))*CS-oz)/dz, t=0; for (let n=0;n<4000 && t<=tm;n++) { const l=celS.get(kc(i,j)); if (l) visto(l); if (tx<tz) { t=tx; tx+=tdx; i+=si; } else { t=tz; tz+=tdz; j+=sj; } } if (mejor) { mejor.x=ox+dx*mejor.t; mejor.y=oy+dy*mejor.t; mejor.z=oz+dz*mejor.t; } return mejor; }
      const NOM={grada:'Gradas',balcon:'Balcón',isla:'Isla de surtidores',surtidor:'Surtidor',cruz:'Cruz'}, MATE=['','losa de hormigón','teja','zinc','fibrocemento','paja'], SUE={1:'hormigón',2:'hormigón',3:'madera',4:'hormigón',5:'tierra'};
      // cómo se llama y de qué es lo que se pisa
      function nombre(s) { if (s.o) { const b=s.o, t=INF.tipo.get(b.t); return {n:b.n||t.nombre,t:t.nombre,m:'',sue:(b.k||b.t)===36&&b.s!==1?'madera':'hormigón',obra:true}; } const e=s.e; if (!e) return {n:'Árbol',t:'',m:'',sue:'madera'}; const t=INF.tipo.get(INF.t[e.i]), n=INF.I.nombres[INF.nom[e.i]]; return {n:n||t.nombre,t:t.nombre,m:s.parte?(NOM[s.parte]||''):MATE[e.mt],parte:s.parte&&NOM[s.parte],sue:s.parte?'hormigón':SUE[e.mt]||'hormigón',casa:true}; }
      // contornos de obras firmes: ahí no crece hierba
      let firmes=null; const obras=()=>firmes||(firmes=(INF?.ob||[]).filter(b=>[30,32,33,35,36,37,39,46].includes(b.k||b.t)).map(b=>{ const s=(b.k||b.t)===39 ? null : (b.sol||[]).find(q=>q.p&&!q.fino), p=s ? s.p : b.p ? Array.from({length:b.p.length/2},(_,i)=>[b.p[i*2],b.p[i*2+1]]) : b.r ? Array.from({length:18},(_,i)=>[b.cc[0]+Math.cos(i/9*Math.PI)*(b.r+.3),b.cc[1]+Math.sin(i/9*Math.PI)*(b.r+.3)]) : null; if (!p) return null; let a=1e9,c=1e9,e=-1e9,d=-1e9; for (const [x,z] of p) { a=Math.min(a,x); c=Math.min(c,z); e=Math.max(e,x); d=Math.max(d,z); } return {p,b:[a,c,e,d]}; }).filter(Boolean));
      return {obras,hondura,mete,prepara,asegura,aprieta,libre,cerca,choca,mueve,suelo,encima,cima,pared,rayo,nombre,lado,dentro,piso0,cubierta,get lista(){ return base; }};
    })();
    // zonas sin hierba para el entorno realista: calzadas (o rodadas, en los caminos de tierra) y casas
    V.mascara=(c,x,z,R)=>{ const X=x*1000, Z=z*1000, r=R*1000, vistos=new Set(); c.strokeStyle=c.fillStyle='#fff'; c.lineCap='butt'; c.lineJoin='round';
      porCalles(X,Z,r,(t,d,px,pz,tx,tz,i,f,k)=>vistos.add(k)); for (const k of vistos) { const t=TR[k], q=t.q, rural=t.s>2.5 && t.t!==7, firme=t.s<2.5; const linea=(o)=>{ c.beginPath(); for (let i=0;i<q.length;i+=2) { let nx=0,nz=0; if (o) { const a=Math.max(0,i-2), b=Math.min(q.length-2,i+2), dx=q[b]-q[a], dz=q[b+1]-q[a+1], L=Math.hypot(dx,dz)||1; nx=-dz/L*o; nz=dx/L*o; } if (i) c.lineTo(q[i]+nx,q[i+1]+nz); else c.moveTo(q[i]+nx,q[i+1]+nz); } c.stroke(); };
        if (rural) { const o=Math.max(.72,t.a*.21); c.lineWidth=.95; linea(o); linea(-o); if (t.t<5.5) { c.globalAlpha=.7; c.lineWidth=t.a*.8; linea(0); c.globalAlpha=1; } } else { c.lineWidth=t.a+(firme?1.9:.3); linea(0); } }
      c.lineWidth=.9; const v2=new Set(); for (let j=Math.floor((Z-r)/CEL);j<=Math.floor((Z+r)/CEL);j++) for (let i=Math.floor((X-r)/CEL);i<=Math.floor((X+r)/CEL);i++) for (const e of casas.get(clave(i,j))||[]) if (!v2.has(e)) { v2.add(e); c.beginPath(); e.p.forEach(([a,b],n)=>n?c.lineTo(a,b):c.moveTo(a,b)); c.closePath(); c.fill(); c.stroke(); } if (SOL.lista) for (const o of SOL.obras()) { if (o.b[2]<X-r||o.b[0]>X+r||o.b[3]<Z-r||o.b[1]>Z+r) continue; c.beginPath(); o.p.forEach(([a,b],n)=>n?c.lineTo(a,b):c.moveTo(a,b)); c.closePath(); c.fill(); c.stroke(); } };

    // ---- coordenadas, nombres y textos
    const UT=new Intl.NumberFormat('es-EC',{maximumFractionDigits:0,useGrouping:true}), zona=cfg.epsg.endsWith('16')?'16 S':'15 S', este=x=>midX+x*1000, norte=z=>midY-z*1000, TIPO=['Vía primaria','Vía secundaria','Vía terciaria','Calle residencial','Vía local','Vía de servicio','Camino rural','Sendero','Calle de convivencia'], PISO=['asfalto','adoquín','hormigón','lastre','tierra','arena','madera','roca'], SUELO=['','Bosque húmedo','Matorral','Pasto','Cultivos','Lava y roca','Arena','Zona construida','Manglar','Cuerpo de agua'], ROSA=['N','NE','E','SE','S','SO','O','NO'];
    const rumbo=y=>ROSA[Math.round(((y%360)+360)%360/45)%8], cardinal=['norte','noreste','este','sureste','sur','suroeste','oeste','noroeste'], hacia=y=>cardinal[Math.round(((y%360)+360)%360/45)%8];
    const coordenadas=(x,z)=>'UTM '+zona+' · '+UT.format(este(x))+' E · '+UT.format(norte(z))+' N';
    function lugarDe(x,z) { let b=null, m=1e9; for (const l of LUG) { const d=Math.hypot(l.x-x*1000,l.z-z*1000); if (d<m) { m=d; b=l; } } return b && m<6000 ? {n:b.n.replace(' · ',', ').replace(/^Punto más alto, /,''),d:m} : null; }
    const cercaDe=l=>!l ? cfg.nombre : (l.d<260 ? l.n : 'a '+metros(l.d)+' de '+l.n)+', '+cfg.nombre;
    let tAviso=0; function avisa(t,ms=3200) { $('vAviso').textContent=t; $('vAviso').hidden=false; clearTimeout(tAviso); tAviso=setTimeout(()=>{ $('vAviso').hidden=true; },ms); }

    // ---- agua del modelo en un punto (m)
    function calado(x,z) { if (!agua || !agua.mesh.visible && !agua.hay[0] && !agua.hay[1]) return 0; if (REAL.caladoEn) return REAL.caladoEn(x,z); const g=agua.g, p=agua.paso*g.cel, i=Math.floor((x*1000-g.x0)/p), j=Math.floor((z*1000-g.z0)/p); return i<0||j<0||i>=agua.ancho||j>=agua.alto ? 0 : agua.calado[j*agua.ancho+i]; }
    const CUERPO=[[.12,'Hasta el tobillo'],[.50,'Hasta la rodilla'],[.80,'Hasta el muslo'],[1.05,'Hasta la cintura'],[1.40,'Hasta el pecho'],[1.70,'Hasta el cuello'],[99,'Por encima de la cabeza']];
    // la cuenca que contiene el punto pasa a ser la activa, para que el agua del modelo aparezca donde se está mirando
    function cuencaEn(x,z) { const X=x*1000, Z=z*1000; return atlas.cuencas.findIndex(c=>{ let den=false; for (const r of c.rings) { const n=r.length, par=Array.isArray(r[0]), px=i=>par?r[i][0]:r[i*2], pz=i=>par?r[i][1]:r[i*2+1], N=par?n:n/2; for (let i=0,j=N-1;i<N;j=i++) if ((pz(i)>Z)!==(pz(j)>Z) && X<(px(j)-px(i))*(Z-pz(i))/(pz(j)-pz(i))+px(i)) den=!den; } return den; }); }
    function activaCuenca() { const i=cuencaEn(C.x,C.z); if (i>=0 && String(i)!==$('basinSelect').value) { $('basinSelect').value=i; $('basinSelect').dispatchEvent(new Event('change')); fly=null; transition=null; dampedTarget=null; updateFollow(false); senal.clear(); } }

    // ---- entrar, cambiar y salir
    function pos() { const d=controls.target.clone().sub(camera.position), h=Math.hypot(d.x,d.z); C.x=camera.position.x; C.y=camera.position.y; C.z=camera.position.z; C.yaw=Math.atan2(d.x,-d.z)/G; C.pit=Math.atan2(d.y,h)/G; C.rol=0; C.fov=camera.fov; }
    function abre(m) {
      const nuevo=modo!=='dron' && modo!=='calle'; if (modo==='elige') cierraElige();
      if (nuevo) { antes={fov:camera.fov,exag:exaggeration,orden:camera.rotation.order,clasico:REAL.apto && !REAL.fallo && !REAL.lenta && REAL.opciones.modo==='clasico'}; if (antes.clasico) REAL.cambia({modo:'auto'}); openToolPanel(null); cancelFlight(); updateFollow(false); updatePlay(false); fly=null; dampedTarget=null; pos(); controls.enabled=false; }
      modo=m; V.on=true; V.calle=m==='calle'; D.auto=null; D.vx=D.vz=D.vg=D.vy=0; S.meta=null; S.recorre=false; S.v=S.dir=S.gr=S.ac=0; S.brazo=undefined; S.zoomF=1; teclas.clear(); alt=0; hud.hidden=capa.hidden=false; hud.setAttribute('aria-label',m==='dron'?'Modo dron':'Vista de terreno');
      const b=document.body.classList; b.add('vuelo'); b.toggle('v-dron',m==='dron'); b.toggle('v-calle',m==='calle'); mandos(); casasYa(); SOL.prepara(); tramos(); llena(); ayuda(); marcas(); capa.focus({preventScroll:true}); if (nuevo) ponDatos(false);
    }
    function ponDatos(v) { V.datos=v; document.body.classList.toggle('v-capas',v); $('vDatos').setAttribute('aria-pressed',String(v)); dirty=true; }
    function relieve(v) { if (exaggeration===v) return; $('exag').value=v; $('exag').dispatchEvent(new Event('input')); }
    const velo=(f)=>{ const e=$('vVelo'); e.classList.add('si'); return new Promise(r=>setTimeout(()=>{ f(); setTimeout(()=>{ e.classList.remove('si'); r(); },90); },reducedMotion.matches?60:280)); };
    // viaje de la cámara: de donde está a un destino, en arco si queda lejos
    function viaja(a,o={}) { const L=Math.hypot(a.x-C.x,a.z-C.z), de={...C}; const alto=Math.max(de.y,a.y); let cima=0; for (let i=1;i<24;i++) cima=Math.max(cima,sue(mez(de.x,a.x,i/24),mez(de.z,a.z,i/24))); const arco=o.recto ? 0 : Math.max(lim(L*.30,0,7),cima+.06-alto,0); viaje={t:0,dur:o.dur||(reducedMotion.matches?.01:lim(1.7+Math.sqrt(L)*1.25,1.7,8)),de,a:{...a,yaw:de.yaw+giro(a.yaw-de.yaw)},arco,L,fin:o.fin,zoom:de.y>a.y*6 && de.y>1.2 && !o.arcoSiempre}; }
    function pasoViaje(dt) {
      const v=viaje, {de,a}=v; v.t=Math.min(1,v.t+dt/v.dur); const s=suave(v.t); let k=s;
      if (v.zoom) { const g0=sue(a.x,a.z), h0=Math.max(.02,de.y-g0), h1=Math.max(.002,a.y-g0), h=h0*Math.pow(h1/h0,s); k=1-(h-h1)/(h0-h1); C.y=g0+h; C.x=mez(de.x,a.x,k); C.z=mez(de.z,a.z,k); C.pit=mez(de.pit,a.pit,Math.pow(s,3)); C.yaw=mez(de.yaw,a.yaw,s); }
      else { C.x=mez(de.x,a.x,s); C.z=mez(de.z,a.z,s); C.y=mez(de.y,a.y,s)+v.arco*4*s*(1-s); const w=v.arco>.05 ? Math.sin(Math.PI*v.t) : 0; C.pit=mez(mez(de.pit,a.pit,s),-42,w*.8); let y=a.yaw; if (v.L>.4) { const r=Math.atan2(a.x-de.x,-(a.z-de.z))/G; y=mez(de.yaw+giro(r-de.yaw),a.yaw+0,escalon(.62,1,v.t)); C.yaw=mez(de.yaw,y,escalon(0,.35,v.t)); } else C.yaw=mez(de.yaw,y,s); }
      C.rol*=.9; C.fov=mez(de.fov,a.fov||C.fov,s); C.y=Math.max(C.y,sue(C.x,C.z)+.0016); if (v.t>=1) { viaje=null; C.yaw=giro(C.yaw); v.fin?.(); }
    }
    function dron(x,z,h,yaw,pit=-14) {
      const calle=modo==='calle'; abre('dron'); const ir=()=>{ D.h=Math.max(h,3); const y=sue(x,z)+D.h/1000; D.y0=y; viaja({x,y,z,yaw,pit,fov:58},{recto:calle && Math.hypot(x-C.x,z-C.z)<.05,dur:calle?2.6:undefined,fin(){ D.rastro=[]; activaCuenca(); }}); };
      if (calle && antes && exaggeration!==antes.exag) velo(()=>{ relieve(antes.exag); C.y=sue(C.x,C.z)+.0017; }).then(ir); else ir();
    }
    function calle(x,z,yaw,rapido=false,R=30,techo=false) {
      const v=techo?null:via(x*1000,z*1000,R); let X=x, Z=z; if (v) { X=v.x/1000; Z=v.z/1000; const a=Math.atan2(v.tx,-v.tz)/G; yaw=Math.abs(giro(a-yaw))<=90 ? a : a+180; } if (techo && S.paso!=='pie') { S.paso='pie'; S.pitA=PIT.pie; }
      const mapa=modo!=='calle'; abre('calle'); const baja2=()=>velo(()=>{ relieve(1); SOL.asegura(X*1000,Z*1000); if (!techo) { const q=SOL.libre(X*1000,Z*1000,S.paso==='pie'?RP+.12:RUEDA[S.paso].m,AP,PP,40,vale); X=q[0]/1000; Z=q[1]/1000; } const q=SOL.suelo(X*1000,Z*1000,techo?1e9:piso(X,Z)*1000+.05,PP); Object.assign(C,{x:X,z:Z,yaw:giro(yaw),pit:S.tercera?PIT[S.paso]:-2,rol:0,fov:S.tercera?60:68}); S.y=q.y/1000; S.sobre=q.s||null; S.trepa=null; S.aire=false; S.vy=S.cae=S.choque=0; S.agua=undefined; S.ojos=1.65; S.rum=C.yaw; S.toque=9; S.mem={}; C.y=S.y+.00165; viaje=null; S.tramo=null; flechasT=0; D.rastro=[]; activaCuenca(); marcas(); if (!REAL.activo && !REAL.previsto) avisa('Para ver calles, casas y árboles elige una calidad en Entorno.',5200); else if (techo) avisa('Estás sobre '+(SOL.nombre(q.s||{}).n)+'. Camina hasta el borde para bajar.',3000); });
      if (!mapa || rapido) baja2(); else { const y=Math.max(sue(X,Z),techo?SOL.cima(X*1000,Z*1000)/1000:0)+.055; viaja({x:X-Math.sin(yaw*G)*.05,y,z:Z+Math.cos(yaw*G)*.05,yaw,pit:-38,fov:60},{recto:C.y-y<.4,fin:baja2}); }
    }
    function sale(porTecla=false) {
      if (modo==='elige') { cierraElige(); return; } if (modo==='mapa' || saliendo) return; saliendo=true; if (rec) graba(); const era=modo, h=Math.max(.02,C.y-sue(C.x,C.z)), x=C.x+Math.sin(C.yaw*G)*Math.min(.25,h*1.2), z=C.z-Math.cos(C.yaw*G)*Math.min(.25,h*1.2), yaw=C.yaw, d=lim(h*9,.9,7);
      const fin=()=>{ const ex=antes.exag, y=landHeight(x,z), i=36*G; const t={x:x-Math.sin(yaw*G)*Math.cos(i)*d,y:y+Math.sin(i)*d,z:z+Math.cos(yaw*G)*Math.cos(i)*d,yaw,pit:-36,fov:antes.fov}; viaja(t,{recto:true,dur:reducedMotion.matches?.01:2.1,fin(){ controls.target.set(x,y,z); camera.up.set(0,1,0); camera.rotation.order=antes.orden; camera.fov=antes.fov; camera.updateProjectionMatrix(); modo='mapa'; V.on=false; if (antes.clasico) REAL.cambia({modo:'clasico'}); V.dron=null; V.senales=[]; saliendo=false; controls.enabled=true; hud.hidden=capa.hidden=true; document.body.classList.remove('vuelo','v-dron','v-calle','v-capas','v-limpio'); V.datos=true; dirty=true; marcas(); guias.visible=false; positionMapControls(); if (porTecla) $(era==='calle'?'irTerreno':'irDron').focus({preventScroll:true}); else document.activeElement?.blur?.(); }}); };
      teclas.clear(); D.auto=null; S.meta=null; guias.visible=false; V.figura=null; FIGURAS.pon(null); SONIDO.paso(null,0); if (exaggeration!==antes.exag) velo(()=>{ relieve(antes.exag); C.y=sue(C.x,C.z)+.006; }).then(fin); else fin();
    }
    let saliendo=false;

    // ---- mandos: teclado, palancas y arrastre
    const teclas=new Set(), pal={I:{x:0,y:0},D:{x:0,y:0}};
    for (const [id,k] of [['vPalI','I'],['vPalD','D']]) { const e=$(id); let p=null; const mueve=ev=>{ const r=e.getBoundingClientRect(), x=(ev.clientX-r.left-r.width/2)/(r.width*.36), y=(ev.clientY-r.top-r.height/2)/(r.height*.36), n=Math.max(1,Math.hypot(x,y)), z=v=>Math.abs(v)<.08?0:v; pal[k].x=z(x/n); pal[k].y=z(y/n); }; e.addEventListener('pointerdown',ev=>{ p=ev.pointerId; e.setPointerCapture(p); mueve(ev); ev.preventDefault(); }); e.addEventListener('pointermove',ev=>{ if (ev.pointerId===p) mueve(ev); }); for (const t of ['pointerup','pointercancel','lostpointercapture']) e.addEventListener(t,ev=>{ if (ev.pointerId===p) { p=null; pal[k].x=pal[k].y=0; } }); e.addEventListener('contextmenu',ev=>ev.preventDefault()); }
    // Fácil: una sola palanca o las teclas de siempre (avanza, retrocede, gira) y dos botones de altura. Experto: dos palancas, como un control real.
    let alt=0; const kk=c=>teclas.has(c)?1:0, ejes=()=>modo==='dron' ? D.facil
      ? {av:lim(kk('KeyW')+kk('ArrowUp')-kk('KeyS')-kk('ArrowDown')-pal.I.y,-1,1),la:0,al:lim(kk('KeyE')+kk('Space')+kk('PageUp')-kk('KeyQ')-kk('PageDown')+alt,-1,1),gi:lim(kk('KeyD')+kk('ArrowRight')-kk('KeyA')-kk('ArrowLeft')+pal.I.x,-1,1)}
      : {av:lim(kk('KeyW')-kk('KeyS')-pal.D.y,-1,1),la:lim(kk('KeyD')-kk('KeyA')+pal.D.x,-1,1),al:lim(kk('ArrowUp')-kk('ArrowDown')+kk('PageUp')-kk('PageDown')-pal.I.y,-1,1),gi:lim(kk('ArrowRight')-kk('ArrowLeft')+kk('KeyE')-kk('KeyQ')+pal.I.x,-1,1)}
      : {av:lim(kk('KeyW')+kk('ArrowUp')-kk('KeyS')-kk('ArrowDown')-pal.I.y,-1,1),...(S.paso==='pie' ? {la:lim(kk('KeyD')-kk('KeyA')+pal.I.x,-1,1),gi:kk('ArrowRight')-kk('ArrowLeft')+kk('KeyE')-kk('KeyQ')} : {la:0,gi:lim(kk('KeyD')+kk('ArrowRight')-kk('KeyA')-kk('ArrowLeft')+pal.I.x,-1,1)}),al:0};
    for (const [id,v] of [['vSube',1],['vBaja',-1]]) { const b=$(id), n=()=>{ alt=0; b.classList.remove('va'); }; b.addEventListener('pointerdown',ev=>{ alt=v; b.classList.add('va'); b.setPointerCapture(ev.pointerId); ev.preventDefault(); ayudaFuera(); }); for (const t of ['pointerup','pointercancel','lostpointercapture']) b.addEventListener(t,n); b.addEventListener('contextmenu',ev=>ev.preventDefault()); b.addEventListener('keydown',ev=>{ if (ev.code==='Enter') { D.h=lim(D.h*(v>0?1.2:1/1.2),2.5,ALTO); ev.preventDefault(); } }); }
    const ORDEN={KeyN:()=>sonido(),KeyT:()=>amplia(),KeyF:()=>foto(),KeyG:()=>graba(),KeyL:()=>luz(),KeyM:()=>ponDatos(!V.datos),KeyH:()=>{ document.body.classList.toggle('v-limpio'); if (document.body.classList.contains('v-limpio')) avisa('Pulsa H para volver a mostrar los mandos'); },KeyO:()=>piloto('orbita'),KeyJ:()=>piloto('rio'),KeyV:()=>piloto('via'),KeyC:()=>modo==='calle'?ojos():tercera(),KeyK:()=>{ if (modo==='dron') experto(); },KeyX:()=>{ if (modo==='dron') frena(); },Digit1:()=>marcha(0),Digit2:()=>marcha(1),Digit3:()=>marcha(2),Digit4:()=>marcha(3),Space:()=>{ if (modo==='calle') salta(); else piloto(null); },KeyR:()=>{ if (modo==='calle') recorre(); },Equal:()=>acerca(.88),NumpadAdd:()=>acerca(.88),Minus:()=>acerca(1/.88),NumpadSubtract:()=>acerca(1/.88)};
    const MUEVE=/^(Key[WASDQE]|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Shift(Left|Right))$/, mueve=c=>MUEVE.test(c) || c==='Space' && modo==='dron' && D.facil;
    window.addEventListener('keydown',e=>{ if (modo==='mapa' || e.ctrlKey || e.metaKey || e.altKey) return; const c=e.target, texto=c.matches?.('select,input:not([type=range]),textarea'); if (e.code==='Escape') { if (!$('realPanel').hidden) return; e.stopPropagation(); e.preventDefault(); sale(true); return; } if (modo==='elige' || texto || saliendo) return; if (e.code==='Space' && c.matches?.('button')) return; if (mueve(e.code)) { teclas.add(e.code); e.preventDefault(); e.stopPropagation(); ayudaFuera(); } else if (ORDEN[e.code] && !e.repeat) { ORDEN[e.code](); e.preventDefault(); e.stopPropagation(); } },true);
    window.addEventListener('keyup',e=>{ if (e.code.startsWith('Shift')) { teclas.delete('ShiftLeft'); teclas.delete('ShiftRight'); } teclas.delete(e.code); },true); window.addEventListener('blur',()=>{ teclas.clear(); alt=0; });
    // mirar con el ratón o el dedo
    const dedos=new Map(); let agarre=null, inerX=0, inerY=0, pellizco=0, apunta=null;
    capa.tabIndex=0; capa.setAttribute('aria-label','Vista libre: arrastra para mirar');
    capa.addEventListener('pointerdown',e=>{ dedos.set(e.pointerId,[e.clientX,e.clientY]); capa.setPointerCapture(e.pointerId); inerX=inerY=0; if (dedos.size===1) agarre={x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY,t:performance.now()}; else { agarre=null; const [a,b]=[...dedos.values()]; pellizco=Math.hypot(a[0]-b[0],a[1]-b[1]); } capa.classList.add('arrastra'); ayudaFuera(); });
    capa.addEventListener('pointermove',e=>{ apunta=[e.clientX,e.clientY]; if (dedos.has(e.pointerId)) dedos.set(e.pointerId,[e.clientX,e.clientY]); if (dedos.size===2) { const [a,b]=[...dedos.values()], d=Math.hypot(a[0]-b[0],a[1]-b[1]); if (pellizco && d>20) acerca(pellizco/d); pellizco=d; return; } if (!agarre || viaje) return; const k=C.fov/innerHeight, dx=e.clientX-agarre.x, dy=e.clientY-agarre.y; agarre.x=e.clientX; agarre.y=e.clientY; C.yaw=giro(C.yaw-dx*k*1.12); C.pit=lim(C.pit+dy*k*1.12,-89,modo==='dron'?35:75); inerX=-dx*k; inerY=dy*k; if (D.auto?.tipo==='orbita') D.auto=null, marcas(); S.giroA=null; });
    const suelta=e=>{ dedos.delete(e.pointerId); if (agarre && e.type==='pointerup' && Math.hypot(e.clientX-agarre.x0,e.clientY-agarre.y0)<7 && performance.now()-agarre.t<420 && !viaje) toca(e.clientX,e.clientY); agarre=null; if (!dedos.size) capa.classList.remove('arrastra'); };
    capa.addEventListener('pointerup',suelta); capa.addEventListener('pointercancel',suelta); capa.addEventListener('pointerleave',()=>{ apunta=null; }); capa.addEventListener('contextmenu',e=>e.preventDefault());
    capa.addEventListener('wheel',e=>{ e.preventDefault(); acerca(Math.exp(lim(e.deltaY,-240,240)*.0011)); },{passive:false});
    function acerca(f) { if (viaje) return; if (modo==='dron') { D.h=lim(D.h*f,2.5,ALTO); if (D.auto?.tipo==='punto') D.auto.h=D.h; } else if (S.tercera) { if (f<1 && S.zoom<=.42) ojos(); else S.zoom=lim(S.zoom*f,.40,3.4); } else if (f>1 && S.zoomF>=1.15) ojos(); else S.zoomF=lim(S.zoomF*f,.26,1.2); }

    // ---- rayo desde la pantalla hasta el suelo, el mar o una pared
    const rayoV=new T.Vector3(); function rayo(px,py,max=60) { rayoV.set(2*px/innerWidth-1,1-2*py/innerHeight,.5).unproject(camera).sub(camera.position).normalize(); const o=camera.position, d=rayoV; let t=.0002, ant=0, r=null; for (let i=0;i<900 && t<max;i++) { const x=o.x+d.x*t, y=o.y+d.y*t, z=o.z+d.z*t, s=sue(x,z); if (y<=s) { let a=ant, b=t; for (let j=0;j<22;j++) { const m=(a+b)/2; if (o.y+d.y*m<=sue(o.x+d.x*m,o.z+d.z*m)) b=m; else a=m; } r={x:o.x+d.x*b,y:o.y+d.y*b,z:o.z+d.z*b,t:b}; break; } ant=t; t+=modo==='calle' && t<.2 ? .0008 : Math.max(.0008,(y-s)*.55,t*.0016); if (d.y>0 && y>cimaM) break; }
      const q=SOL.rayo(o.x*1000,o.y*1000,o.z*1000,d.x,d.y,d.z,Math.min(r?r.t:max,modo==='calle'?.5:modo==='dron'?3:14)*1000); return q ? {x:q.x/1000,y:q.y/1000,z:q.z/1000,t:q.t/1000,s:q.s,techo:q.techo,pared:!q.techo} : r; }
    const cimaM=(()=>{ let m=0; for (let i=0;i<elevation.length;i++) if (elevation[i]>m) m=elevation[i]; return m/10000*4+.01; })();

    // ---- dron
    const RD=.42; function pasoDron(dt) {
      const e=ejes(), turbo=kk('ShiftLeft')||kk('ShiftRight')?2.5:1, fh=lim(Math.sqrt(D.h/60),1,4), vm=D.vel*turbo*fh; if ((e.av||e.la) && D.auto) { D.auto=null; marcas(); }
      const s=Math.sin(C.yaw*G), c=Math.cos(C.yaw*G); let vx=(s*e.av+c*e.la)*vm, vz=(-c*e.av+s*e.la)*vm, dg=e.gi*(D.facil?62:48), pitA=null;
      if (D.auto) { const r=guiaDron(D.auto,dt,vm); if (r) { vx=r.vx; vz=r.vz; if (r.yaw!==undefined && !agarre && !e.gi) dg=lim(giro(r.yaw-C.yaw)*1.8,-60,60); if (r.pit!==undefined && !agarre) pitA=r.pit; } else { D.auto=null; marcas(); } }
      // responde pronto al mando y, al soltarlo, frena solo
      const k=baja(dt,e.av||e.la||D.auto ? .42 : .30); D.vx+=(vx-D.vx)*k; D.vz+=(vz-D.vz)*k; D.vg+=(dg-D.vg)*baja(dt,dg?.20:.12); C.yaw=giro(C.yaw+D.vg*dt); if (!agarre) { C.yaw=giro(C.yaw+inerX); C.pit=lim(C.pit+inerY,-89,35); inerX*=Math.exp(-dt*7); inerY*=Math.exp(-dt*7); if (Math.abs(inerX)<.002) inerX=0; if (Math.abs(inerY)<.002) inerY=0; } if (pitA!==null) C.pit+=(pitA-C.pit)*baja(dt,1.2);
      // lo construido es sólido: el dron choca, resbala por la pared y se posa sobre los techos
      const x0=C.x*1000, z0=C.z*1000, yc=C.y*1000, alla=yc-sue(C.x,C.z)*1000<75; if (alla) SOL.asegura(x0,z0); const m=alla ? SOL.mueve(x0,z0,D.vx*dt,D.vz*dt,yc-.32,RD,.60,.02) : {x:x0+D.vx*dt,z:z0+D.vz*dt,c:null}; if (m.c) { const q=m.c, vn=D.vx*q.nx+D.vz*q.nz; if (vn<0) { D.vx-=vn*1.12*q.nx; D.vz-=vn*1.12*q.nz; if (vn<-9) avisa('El dron tocó '+(q.s.e?'un edificio':'un obstáculo')+'. Sube o rodéalo.',1600); } if (D.auto && D.auto.tipo!=='rio' && vn<-1.5) D.h=Math.max(D.h,D.h+dt*9); }
      C.x=lim(m.x/1000,-width/2-2.5,width/2+2.5); C.z=lim(m.z/1000,-depth/2-2.5,depth/2+2.5);
      if (e.al) { D.h=lim(D.h+e.al*lim(D.vel*.45,7,26)*turbo*Math.max(1,D.h/45)*dt,1.2,ALTO); if (D.auto?.tipo==='punto') D.auto.h=D.h; }
      // altura sobre el suelo: mira hasta 2,6 s adelante para subir antes de la ladera y, si va deprisa, por encima de lo construido
      const aqui=sue(C.x,C.z), vr=Math.hypot(D.vx,D.vz), sobre=alla ? SOL.suelo(C.x*1000,C.z*1000,yc-.30,.02,-1e6) : {y:-1e6}; let base=aqui, casa=0; for (const t of [.35,.6,1.2,1.9,2.6]) { const ax=C.x+D.vx*t/1000, az=C.z+D.vz*t/1000, q=sue(ax,az); base=Math.max(base,mez(aqui,q,q>aqui ? .92-.10*t : 0)); if (t<1.5 && vr>5 && (D.facil||D.auto) && alla) casa=Math.max(casa,SOL.cima(ax*1000,az*1000,1.2)/1000+.0016); }
      const min=Math.max(aqui+.0012,sobre.y/1000+.00075); if (e.al<0) D.h=Math.max(D.h,(min-base)*1000); const yo=Math.max(base+D.h/1000,casa,min), dif=yo-C.y; D.vy+=(lim(dif*1000*1.25,-12-D.h*.25-vr*.35,14+D.h*.3+vr*.7)-D.vy)*baja(dt,casa>base+D.h/1000?.12:.28); let y1=C.y+D.vy*dt/1000; if (D.vy>0 && alla) { const t=SOL.encima(C.x*1000,C.z*1000,yc,RD); if (y1*1000+.3>t) { y1=(t-.3)/1000; D.vy=0; D.h=Math.min(D.h,Math.max(1.2,(y1-base)*1000)); } } C.y=Math.max(y1,min,aqui+Math.min(D.h*.45,12)/1000*(sobre.y>-1e5?0:1));
      const vl=D.vx*c+D.vz*s, mece=reducedMotion.matches?0:1, w=Math.hypot(REAL.U?.uViento.value.x||0,REAL.U?.uViento.value.y||0); D.yo+=dt; const rA=lim(vl*.16,-5,5)+lim(D.vg*Math.min(1,vr/20)*.09,-5,5)+mece*Math.sin(D.yo*.9)*.012*lim(w,1,30)*Math.exp(-vr/25); C.rol+=(rA-C.rol)*baja(dt,.45); C.fov+=(58+7*lim(vr/160,0,1)-C.fov)*baja(dt,.5);
      const u=D.rastro[D.rastro.length-1]; if (!u || Math.hypot(u[0]-C.x,u[1]-C.z)>Math.max(.006,vr*.0003)) { D.rastro.push([C.x,C.z]); if (D.rastro.length>900) D.rastro.splice(0,300); }
    }
    // piloto automático: a la velocidad elegida, con un tope según lo que siga
    function guiaDron(a,dt,vm) {
      if (a.tipo==='punto') { const dx=(a.x-C.x)*1000, dz=(a.z-C.z)*1000, L=Math.hypot(dx,dz); if (L<1.5) return null; const v=Math.min(Math.max(vm,Math.min(420,L/4)),L*.9+.3); return {vx:dx/L*v,vz:dz/L*v,yaw:L>12?Math.atan2(dx,-dz)/G:undefined}; }
      if (a.tipo==='orbita') { const dx=(C.x-a.x)*1000, dz=(C.z-a.z)*1000, L=Math.hypot(dx,dz)||1, v=Math.min(vm,a.r*.20), e=(a.r-L)*.5; return {vx:-dz/L*v+dx/L*lim(e,-v,v),vz:dx/L*v+dz/L*lim(e,-v,v),yaw:Math.atan2(-dx,dz)/G,pit:Math.atan2(sue(a.x,a.z)-C.y,L/1000)/G+4}; }
      if (a.tipo==='rio') { const p=route?.path; if (!p) return null; vm=Math.min(vm,55); a.m+=vm*dt; const P=enRuta(p,a.m), Q=enRuta(p,a.m+Math.max(26,D.h*1.1,vm*1.2)); if (a.m>=p[p.length-1][2]-2) { avisa('Fin del cauce'); return null; } const dx=P[0]-C.x*1000, dz=P[1]-C.z*1000, L=Math.hypot(dx,dz); if (L>90) a.m-=vm*dt; return {vx:dx*.55+(P[2])*vm,vz:dz*.55+(P[3])*vm,yaw:Math.atan2(Q[0]-C.x*1000,-(Q[1]-C.z*1000))/G,pit:-lim(12+D.h*.12,14,34)}; }
      if (a.tipo==='via') { vm=Math.min(vm,40); const o=sigueVia(C.x*1000,C.z*1000,a.yaw,Math.max(9,vm*1.1),a); if (!o) { avisa('La vía termina aquí'); return null; } a.yaw=o.yaw; const n=Math.hypot(o.dx,o.dz)||1; return {vx:o.dx/n*vm,vz:o.dz/n*vm,yaw:o.yaw,pit:-lim(9+D.h*.13,10,32)}; }
      return null;
    }
    function enRuta(p,m) { let a=0,b=p.length-1; m=lim(m,0,p[b][2]); while (b-a>1) { const c=(a+b)>>1; if (p[c][2]<=m) a=c; else b=c; } const A=p[a], B=p[b], f=(m-A[2])/((B[2]-A[2])||1), L=Math.hypot(B[0]-A[0],B[1]-A[1])||1; return [mez(A[0],B[0],f),mez(A[1],B[1],f),(B[0]-A[0])/L,(B[1]-A[1])/L]; }
    // siguiente punto de la vía en la dirección que se lleva: parte del tramo mejor alineado, avanza por su eje y continúa en el que sigue
    const resta=(q,i,f,sg)=>{ let l=(sg>0?1-f:f)*Math.hypot(q[i]-q[i-2],q[i+1]-q[i-1]); for (let a=i+sg*2;l<3 && a>=2 && a<q.length;a+=sg*2) l+=Math.hypot(q[a]-q[a-2],q[a+1]-q[a-1]); return l; };
    function sigueVia(x,z,yaw,adelanto=6,mem={}) {
      let ux=Math.sin(yaw*G), uz=-Math.cos(yaw*G); const elige=(X,Z,R,min,menos)=>{ let b=null, m=min; porCalles(X,Z,R,(t,d,px,pz,tx,tz,i,f,k)=>{ if (k===menos) return; let c=tx*ux+tz*uz, sg=1; if (c<0) { c=-c; sg=-1; } if (c<.28 || resta(t.q,i,f,sg)<1.2) return; const p=c*3-d*.22-(t.t>=5&&t.t!==8?.3:0)+(k===mem.k?.35:0); if (p>m) { m=p; b={t,k,px,pz,tx:tx*sg,tz:tz*sg,d,sg,i,f}; } }); return b; };
      const b=elige(x,z,mem.R||11,-1e9,-1); if (!b) return null; mem.k=b.k; let c=b, r=adelanto, X=b.px, Z=b.pz;
      for (let h=0;h<5 && r>0;h++) { const q=c.t.q; let i=c.sg>0?c.i:c.i-2; for (;r>0 && i>=0 && i<q.length;i+=c.sg*2) { const dx=q[i]-X, dz=q[i+1]-Z, L=Math.hypot(dx,dz); if (L>1e-4) { ux=dx/L; uz=dz/L; } if (L>=r) { X+=ux*r; Z+=uz*r; r=0; break; } X=q[i]; Z=q[i+1]; r-=L; } if (r<=0) break; const n=elige(X,Z,6,-.6,c.k); if (!n) break; c=n; X=n.px; Z=n.pz; }
      const dx=X-x, dz=Z-z, L=Math.hypot(dx,dz); if (L<.5) return null; const w=c===b?.35:.15; return {dx,dz,yaw:Math.atan2(b.tx*w+dx/L*(1-w),-(b.tz*w+dz/L*(1-w)))/G,t:b.t,d:b.d,tx:b.tx,tz:b.tz};
    }
    function piloto(tipo) {
      if (modo!=='dron' || viaje) return; if (!tipo || D.auto?.tipo===tipo) { D.auto=null; marcas(); return; }
      if (tipo==='orbita') { const p=Math.max(-C.pit,6), L=lim((C.y-sue(C.x,C.z))/Math.tan(p*G),.03,.9), x=C.x+Math.sin(C.yaw*G)*L, z=C.z-Math.cos(C.yaw*G)*L; D.auto={tipo,x,z,r:L*1000}; }
      else if (tipo==='via') { const v=via(C.x*1000,C.z*1000,500); if (!v) { avisa('No hay vías a menos de 500 m'); return; } const a=Math.atan2(v.tx,-v.tz)/G, y=Math.abs(giro(a-C.yaw))<=90?a:a+180; const va=()=>{ D.auto={tipo,yaw:giro(y),R:14}; marcas(); }; if (v.d>10) viaja({x:v.x/1000,z:v.z/1000,y:sue(v.x/1000,v.z/1000)+Math.max(D.h,9)/1000,yaw:y,pit:-14,fov:58},{recto:true,dur:lim(v.d/45,1.6,6),fin:va}); else va(); if (D.h>70) { D.h=32; } }
      else if (tipo==='rio') { const p=route?.path; if (!p) return; let m=0, b=1e18; for (const q of p) { const d=(q[0]-C.x*1000)**2+(q[1]-C.z*1000)**2; if (d<b) { b=d; m=q[2]; } } if (m>p[p.length-1][2]-120 || Math.sqrt(b)>1800) m=0; const P=enRuta(p,m), y=Math.atan2(P[2],-P[3])/G, va=()=>{ D.auto={tipo,m}; marcas(); }; if (D.h>90) D.h=38; if (Math.hypot(P[0]-C.x*1000,P[1]-C.z*1000)>40) viaja({x:P[0]/1000,z:P[1]/1000,y:sue(P[0]/1000,P[1]/1000)+D.h/1000,yaw:y,pit:-18,fov:58},{fin:va}); else va(); avisa('Cauce principal de la '+route.basin.name+', aguas abajo'); }
      marcas();
    }
    function tercera() { if (modo!=='dron') return; D.tercera=!D.tercera; marcas(); }
    // --- órdenes nuevas: velocidad, tipo de mandos, freno y punto de vista
    function marcha(i) { if (modo!=='dron') return; D.vel=MARCHAS[i]; marcas(); avisa('Velocidad '+['suave','normal','rápida','turbo'][i]+' · hasta '+dec(D.vel*lim(Math.sqrt(D.h/60),1,4)*3.6)+' km/h a esta altura',1600); }
    function mandos() { const b=document.body.classList; b.toggle('v-facil',D.facil); const t=modo!=='dron'||D.facil ? ['avanza','atrás','gira','gira'] : ['sube','baja','gira','gira']; [...$('vPalI').querySelectorAll('em')].forEach((e,i)=>{ e.textContent=t[i]; }); }
    function experto() { D.facil=!D.facil; guarda1('mandos',D.facil?'facil':'experto'); teclas.clear(); mandos(); marcas(); ayuda(); avisa(D.facil?'Mandos fáciles: una palanca para moverte y dos botones de altura':'Mandos expertos: dos palancas, como un control real',2600); }
    function frena() { D.auto=null; D.vx=D.vz=0; marcas(); }
    function ojos() { if (modo!=='calle') return; S.tercera=!S.tercera; S.zoom=S.tercera?1:S.zoom; S.zoomF=1; S.brazo=S.tercera?.6:undefined; S.toque=9; if (S.tercera) C.pit=PIT[S.paso]; else { C.yaw=S.rum; C.pit=-3; } marcas(); }
    function cambiaPaso(q) { if (S.paso===q) return; S.paso=q; S.v=S.dir=S.gr=S.ac=0; S.meta=null; S.zoom=1; S.pitA=PIT[q]; S.choque=0; if (S.trepa) { S.trepa=null; S.aire=true; } if (S.tercera) C.pit=PIT[q]; if (q!=='pie') { const x=C.x*1000, z=C.z*1000, R=RUEDA[q], cabe=!S.sobre?.e && !S.aire && seco(x,z) && R.cuerpo.every(([d,r])=>!SOL.mueve(x+Math.sin(S.rum*G)*d,z-Math.cos(S.rum*G)*d,0,0,S.y*1000,r,R.alto,R.paso).c); if (!cabe) { const v=via(x,z,60); if (v) { C.x=v.x/1000; C.z=v.z/1000; S.y=piso(C.x,C.z); S.aire=false; S.sobre=null; S.rum=giro(Math.atan2(v.tx,-v.tz)/G+(Math.abs(giro(Math.atan2(v.tx,-v.tz)/G-C.yaw))>90?180:0)); C.yaw=S.rum; } } } marcas(); ayuda(); }

    // ---- a pie: pisa el terreno, las calles y las cubiertas; choca con lo construido, trepa, salta y cae
    const piso=(x,z)=>{ const v=via(x*1000,z*1000,5); const en=v && v.d<v.t.a/2+.6; return en && v.t.t===7 && ground(x,z)<=.0001 ? Math.max(sue(x,z)+.00012,.00122) : sue(x,z)+(en ? .00012 : 0); };
    // A pie se camina hacia donde se mira; la bicicleta y la camioneta llevan rumbo propio y giran como ruedan (radio de giro real).
    const RUEDA={bici:{L:1.05,giro:30,sube:2.2,frena:5,m:.5,paso:.20,alto:1.6,cuerpo:[[.56,.36],[-.56,.36]]},auto:{L:3.1,giro:33,sube:3.4,frena:8,m:1.2,paso:.30,alto:1.9,cuerpo:[[1.78,.96],[0,.98],[-1.78,.96]]}}, RP=.36, AP=1.74, PP=.45;
    const seco=(a,b)=>ground(a/1000,b/1000)>-.0007 || Boolean(via(a,b,4)), vale=(a,b)=>ground(a/1000,b/1000)>-.005 || Boolean(via(a,b,4)) || SOL.cima(a,b,22)>-1e8;
    // donde hace pie: el fondo en la orilla (con el agua al pecho como mucho), la pasarela o el terreno
    const apoyo=(a,b)=>{ const g=piso(a/1000,b/1000)*1000, f=ground(a/1000,b/1000)*1000; return f<-.3 && g<.5 ? Math.max(f,-1.62) : g; };
    const rumboA=(ux,uz)=>Math.atan2(ux,-uz)/G;
    function pasoCalle(dt) {
      const e=ejes(), R=RUEDA[S.paso], corre=kk('ShiftLeft')||kk('ShiftRight')?2:1, vm=PASO[S.paso][0]*corre, manda=e.av||e.la||(R && e.gi); if (manda) { S.meta=null; if (e.av<0||e.la||(R && e.gi)) S.recorre=false; } let x=C.x*1000, z=C.z*1000, y=S.y*1000, vx=0, vz=0, tope=vm; const mira=R||S.tercera ? S.rum : C.yaw; SOL.asegura(x,z);
      if (S.recorre) { const o=sigueVia(x,z,S.rumbo??mira,Math.max(5,vm*(R?.9:1.1)),S.mem||(S.mem={})); if (o) { const n=Math.hypot(o.dx,o.dz); vx=o.dx/n; vz=o.dz/n; S.rumbo=o.yaw; if (!agarre && !S.tercera && !R) S.giroA=o.yaw; } else { S.recorre=false; marcas(); avisa('La vía termina aquí'); } }
      else if (S.meta) { const dx=S.meta.x-x, dz=S.meta.z-z, L=Math.hypot(dx,dz); if (L<(R?1.2:.35)) S.meta=null; else { tope=R ? Math.min(vm,L*.8+.8) : Math.max(vm,Math.min(S.tercera?4.2:11,L*1.5+1)); let ux=dx/L, uz=dz/L; if (S.meta.via && L>4 && !S.sobre) { const o=sigueVia(x,z,Math.atan2(dx,-dz)/G,R?6:4.5,S.meta); if (o && (o.dx*ux+o.dz*uz)>0) { const n=Math.hypot(o.dx,o.dz); ux=o.dx/n; uz=o.dz/n; } } vx=ux; vz=uz; if (!R) tope=Math.min(tope,L*2.2+.4); } }
      else if (!R && (e.av||e.la)) { const s=Math.sin(C.yaw*G), c=Math.cos(C.yaw*G); vx=s*e.av+c*e.la; vz=-c*e.av+s*e.la; if (e.av && !e.la && !S.sobre && !S.aire && !(S.choque>0)) { // imán suave: si se avanza casi a lo largo de una vía, el paso la sigue
          const w=e.av>0?C.yaw:C.yaw+180, o=sigueVia(x,z,w,6,S.mem||(S.mem={})); if (o && o.d<o.t.a/2+.4 && Math.abs(giro(o.yaw-w))<24) { const n=Math.hypot(o.dx,o.dz); vx=mez(vx,o.dx/n,.7); vz=mez(vz,o.dz/n,.7); if (!S.tercera && e.av>0 && !agarre && Math.abs(giro(o.yaw-C.yaw))>2) S.giroA=C.yaw+giro(o.yaw-C.yaw)*.6; } } const n=Math.hypot(vx,vz)||1; const f=Math.min(1,Math.hypot(e.av,e.la)); vx=vx/n*f; vz=vz/n*f; }
      if (S.trepa) [x,z,y]=pasoTrepa(dt,x,z,y,e);
      else if (R) {
        // --- con ruedas: v es la rapidez con signo (marcha atrás) y dir el ángulo del volante
        const solo=vx||vz; let quiere=0, dir=0; if (solo) { const d=giro(Math.atan2(vx,-vz)/G-S.rum); dir=lim(Math.atan2(2*R.L*Math.sin(d*G),Math.max(4,Math.abs(S.v)*.9))/G*1.25+(Math.abs(d)>90?Math.sign(d)*R.giro:0),-R.giro,R.giro); quiere=tope*lim(1.12-Math.abs(d)/62,.22,1); if (Math.abs(d)>75) S.rum=giro(S.rum+Math.sign(d)*dt*70); }
        else { quiere=e.av>0 ? vm*e.av : e.av<0 ? (S.v>.4 ? 0 : -vm*.32) : 0; dir=e.gi*R.giro*lim(1.15-Math.abs(S.v)/(vm*1.7+4),.34,1); if (!e.gi && S.v>1 && e.av>0) { const o=sigueVia(x,z,S.rum,Math.max(6,S.v*1.0),S.mem||(S.mem={})); if (o && o.d<o.t.a/2+2 && Math.abs(giro(o.yaw-S.rum))<34) { const d=giro(Math.atan2(o.dx,-o.dz)/G-S.rum); dir=lim(Math.atan2(2*R.L*Math.sin(d*G),Math.max(5,S.v*.9))/G,-R.giro,R.giro); } } }
        S.dir+=(dir-S.dir)*baja(dt,.16); const a=quiere>S.v ? (S.v<0?R.frena:R.sube*lim(1.3-S.v/(vm*1.4),.35,1.3)) : R.frena*(e.av||solo?1:.45), v0=S.v; if (!S.aire) S.v+=lim(quiere-S.v,-a*dt,a*dt); S.ac=(S.ac||0)+((S.v-v0)/Math.max(dt,.001)-(S.ac||0))*baja(dt,.18); const giraR=S.v*Math.tan(S.dir*G)/R.L/G; S.rum=giro(S.rum+giraR*dt); S.gr=(S.gr||0)+(giraR-(S.gr||0))*baja(dt,.2);
        // la carrocería son dos o tres círculos: cada golpe la aparta y la endereza contra la pared
        const x0=x, z0=z; let px=0, pz=0; x+=Math.sin(S.rum*G)*S.v*dt; z-=Math.cos(S.rum*G)*S.v*dt; for (let j=0;j<3;j++) { let mov=false; for (const [d,r] of R.cuerpo) { const s=Math.sin(S.rum*G), c=Math.cos(S.rum*G), X=x+s*d, Z=z-c*d, m=SOL.mueve(X,Z,0,0,y,r,R.alto,S.aire?.05:R.paso), ax=m.x-X, az=m.z-Z; if (Math.hypot(ax,az)<1e-4) continue; mov=true; x+=ax; z+=az; px+=ax; pz+=az; if (d) S.rum=giro(S.rum+lim((ax*c+az*s)/d*.5/G,-6,6)); } if (!mov) break; }
        const k=Math.hypot(px,pz); if (k>.0015) { const f=Math.abs((Math.sin(S.rum*G)*px-Math.cos(S.rum*G)*pz)/k); S.choque=(S.choque||0)+dt; if (f>.72) { if (Math.abs(S.v)>1.5) avisa('Es un sólido: no se puede atravesar. Gira o retrocede.',1800); S.v*=Math.max(0,1-dt*26); S.meta=null; if (S.recorre && S.choque>.4) { S.recorre=false; marcas(); } } else S.v*=1-f*f*Math.min(1,dt*7); } else S.choque=0;
        const s=Math.sin(S.rum*G), c=-Math.cos(S.rum*G), mo=R.cuerpo[0][0]*Math.sign(S.v||1), firme=(a,b)=>SOL.hondura(a,b)<.4 && (seco(a,b)||Boolean(SOL.suelo(a,b,y,1).s)); if (!firme(x+s*mo,z+c*mo) && firme(x0+s*mo*.5,z0+c*mo*.5)) { x=x0; z=z0; if (Math.abs(S.v)>1.5) avisa('Hasta aquí llega la tierra.',1800); S.v=0; S.meta=null; if (S.recorre) { S.recorre=false; marcas(); } } S.anda=(S.anda||0)+S.v*dt;
        y=cae(dt,x,z,y,R.paso,R.alto,piso(x/1000,z/1000)*1000);
      } else {
        const va=Math.hypot(vx,vz)*tope, x0=x, z0=z; S.v=Math.max(0,S.v); S.v+=(va-S.v)*baja(dt,S.aire?1.1:va>S.v?.28:.16); if (va>0) { const n=Math.hypot(vx,vz)||1; S.dx=vx/n; S.dz=vz/n; } const an=S.v>.02 && S.dx!==undefined ? S.v*dt : 0, m=SOL.mueve(x,z,an?S.dx*an:0,an?S.dz*an:0,y,RP,AP,S.aire?.15:PP), q=m.c; S.preso=q?.preso ? (S.preso||0)+dt : 0; if (S.preso>.3 && SOL.aprieta(x,z,y,RP,AP,PP)>.05) { [x,z]=SOL.libre(x,z,RP,AP,PP,12,vale); S.preso=0; m.x=x; m.z=z; } if (vale(m.x,m.z) || !vale(x,z)) { x=m.x; z=m.z; } else if (vale(m.x,z)) x=m.x; else if (vale(x,m.z)) z=m.z; else { S.v=0; S.meta=null; if (S.recorre) { S.recorre=false; marcas(); } }
        const d=Math.hypot(x-x0,z-z0); if (an) { S.anda=(S.anda||0)+Math.min(d,an); if (d<an*.5) S.v=Math.max(d/Math.max(dt,.001),S.v*(1-Math.min(1,dt*9))); if (va>0) { const g=giro(rumboA(S.dx,S.dz)-S.rum); S.gr=(S.gr||0)+(g*4-(S.gr||0))*baja(dt,.2); S.rum=giro(S.rum+g*baja(dt,.13)); } }
        // contra una pared: si se va a un punto se sube solo; si no, avisa que se puede trepar
        const fr=q&&va>0 ? -(q.nx*S.dx+q.nz*S.dz) : 0; S.choque=fr>.45 && q.s && !q.s.fino ? (S.choque||0)+dt : 0; if (S.choque>.1 && !S.aire) { const al=q.top-y, M=S.meta, suyo=M?.sube && (q.s===M.sube || q.s.e && q.s.e===M.sube.e); if (q.pozo || M && (al<1.35 || suyo || M.sube && S.choque>.7) || M?.sube===undefined && M && S.choque>1.6 && (S.meta=null)) empiezaTrepa(q,x,z,y); else if (!M && S.choque>.45 && !S.sabe) { S.sabe=true; avisa(tactil.matches?'Toca «Subir» para trepar.':'Pulsa Espacio para trepar.',2600); } if (S.meta && S.choque>2.2) S.meta=null; if (S.recorre && S.choque>1.2) { S.recorre=false; marcas(); } }
        if (!S.trepa) y=cae(dt,x,z,y,PP,AP,apoyo(x,z)); S.dir*=Math.exp(-dt*6); S.ac=0;
      }
      C.x=x/1000; C.z=z/1000; S.y=y/1000; const vaiven=reducedMotion.matches||S.paso!=='pie'||S.v>3.4||S.tercera||S.aire||S.trepa ? 0 : Math.sin((S.anda||0)*4.3)*.000016*lim(S.v/1.6,0,1), cal=calado(C.x,C.z), hondo=S.agua!==undefined ? Math.max(0,S.agua-y) : cal>0 ? Math.max(0,sue(C.x,C.z)*1000+cal-y) : y<-.45 && !S.sobre ? -.4-y : 0; S.hondo=hondo; const ojos=Math.max(S.paso==='auto'?1.5:1.65,hondo>1.05?hondo+.55:0); S.ojos+=(ojos-S.ojos)*baja(dt,.5); C.y=S.y+(S.ojos-.34*(S.cae||0))/1000+vaiven;
      // --- la mirada: giro con teclas, con el dedo y, en tercera persona o sobre ruedas, la cámara vuelve sola detrás de quien se mueve
      if (R) { if (!S.tercera) C.yaw=giro(C.yaw+(S.gr||0)*dt); } else S.vg+=(e.gi*62-S.vg)*baja(dt,.16); if (!R) C.yaw=giro(C.yaw+S.vg*dt); if (e.gi) S.giroA=null;
      if (agarre) S.toque=0; else S.toque=(S.toque||0)+dt; const anda=Math.abs(S.v)>.25, d0=giro(S.rum-C.yaw);
      if ((S.tercera||R) && anda && !agarre && S.toque>(R?.9:1.3) && !(e.gi && !R)) { const f=S.v<0&&R ? 0 : R ? 1 : e.av<0&&!e.la ? 0 : lim(1.25-Math.abs(d0)/150,0,1)*(e.la?.55:1); C.yaw=giro(C.yaw+d0*f*baja(dt,R?.42:.85)); if (S.toque>2.6) C.pit+=(S.pitA-C.pit)*baja(dt,2.2)*f; }
      if (S.giroA!==null && !agarre) { const d=giro(S.giroA-C.yaw); C.yaw=giro(C.yaw+d*baja(dt,.75)); if (Math.abs(d)<.4) S.giroA=null; } if (!agarre) { C.yaw=giro(C.yaw+inerX); C.pit=lim(C.pit+inerY,-89,75); inerX*=Math.exp(-dt*8); inerY*=Math.exp(-dt*8); if (Math.abs(inerX)<.002) inerX=0; if (Math.abs(inerY)<.002) inerY=0; } C.rol*=Math.exp(-dt*6);
      const fA=(S.tercera ? {pie:60,bici:62,auto:63}[S.paso] : 68)*S.zoomF+(R?4*lim(Math.abs(S.v)/14,0,1):0); C.fov+=(fA-C.fov)*baja(dt,.35);
    }
    // gravedad: sube los escalones que alcanza el pie, cae si se acaba el piso y no atraviesa lo que tiene encima
    function cae(dt,x,z,y,paso,alto,g0) {
      const q=SOL.suelo(x,z,y,S.aire?.12:paso,g0), g=q.y; S.agua=q.agua; S.cae=(S.cae||0)*Math.exp(-dt*7);
      if (S.aire) { S.vy=(S.vy||0)-9.81*dt; const t=S.vy>0 ? SOL.encima(x,z,y+alto*.7,.2) : 1e9; y+=S.vy*dt; if (y+alto>t) { y=Math.min(y,t-alto); S.vy=0; } if (y<=g) { S.cae=lim(-S.vy/9,0,1); y=g; S.aire=false; S.vy=0; } }
      else if (g<y-Math.max(paso,.3)) { S.aire=true; S.vy=0; } else y+=(g-y)*baja(dt,g>y?.055:.07);
      S.sobre=S.aire ? null : q.s||null; return y;
    }
    // ---- trepar: sube pegado a la pared, asoma el cuerpo y queda de pie arriba. S baja; Espacio se suelta
    const tactil=window.matchMedia('(hover:none),(pointer:coarse)');
    function empiezaTrepa(q,x,z,y) {
      const T={s:q.s,nx:q.nx,nz:q.nz,top:q.top,y0:y,t:0}; S.aire=false; S.vy=0; S.v=0; S.recorre=false; S.choque=0; if (q.top-y>1.6) { const libre=(X,Z)=>SOL.encima(X,Z,y+1.4,.26)>q.top-.05; if (!libre(x,z)) for (const o of [.6,-.6,1.2,-1.2,1.8,-1.8,2.4,-2.4,3.2,-3.2]) { const X=x-q.nz*o, Z=z+q.nx*o; if (SOL.choca(q.s,X,Z,1.4,y,1.7,.02) && libre(X,Z) && !SOL.mueve(X,Z,0,0,y,.3,AP,PP).c) { T.lx=X; T.lz=Z; break; } } } S.trepa=T; marcas();
    }
    function pasoTrepa(dt,x,z,y,e) {
      const T=S.trepa, fin=()=>{ S.trepa=null; marcas(); }; S.v=0; T.t+=dt; S.sobre=null; S.agua=undefined;
      if (T.k!==undefined) { T.k=Math.min(1,T.k+dt/T.dur); const m=Math.max(T.top,T.y1), a=suave(lim(T.k/.55,0,1)), b=suave(lim((T.k-.55)/.45,0,1)), c=suave(lim((T.k-.30)/.70,0,1)); x=mez(T.x0,T.x1,c); z=mez(T.z0,T.z1,c); y=T.k<.55 ? mez(T.ya,m,a) : mez(m,T.y1,b); if (T.k>=1) { fin(); S.aire=false; if (S.meta) S.meta.sube=null; } return [x,z,y]; }
      if (T.lx!==undefined) { const k=baja(dt,.10); x+=(T.lx-x)*k; z+=(T.lz-z)*k; if (Math.hypot(T.lx-x,T.lz-z)<.06) T.lx=undefined; }
      const A=1.5, q=SOL.choca(T.s,x,z,A,y,1.7,.02); if (!q) { fin(); S.aire=true; return [x,z,y]; } T.nx=q.nx; T.nz=q.nz; T.top=q.top; const E=T.s.e && !T.s.parte ? T.s.e : null, sale=E && E.vuelo>.1 ? E.vuelo*escalon(E.y*1000+E.al-2.1,E.y*1000+E.al-1.35,y) : 0, d=A-q.k, w=RP+.02+sale; x+=q.nx*(w-d)*baja(dt,.07); z+=q.nz*(w-d)*baja(dt,.07); S.rum=giro(S.rum+giro(rumboA(-q.nx,-q.nz)-S.rum)*baja(dt,.09));
      y+=(e.av<0 ? -2.6 : Math.max(2.1,(T.top-T.y0)/7))*dt; if (e.av<0) { const g=SOL.suelo(x,z,y+.15,.3,apoyo(x,z)).y; if (y<=g) { fin(); return [x,z,g]; } return [x,z,y]; }
      if (y>=T.top-1.05) { const an=T.s.borde ? T.s.borde.w : 0, n=q.nx, m=q.nz; let k=d+an+RP+.14, s=SOL.suelo(x-n*k,z-m*k,T.top+.5,.3,-1e6), piso1=T.top-(T.s.borde ? T.s.borde.h : 0); if (s.y<piso1-1.3) { k=d+.12; s=SOL.suelo(x-n*k,z-m*k,T.top+.3,.3,-1e6); if (s.y<piso1-1.3) s={y:T.top}; } Object.assign(T,{k:0,dur:T.top-T.y0<1.4?.50:.66,x0:x,z0:z,ya:y,x1:x-n*k,z1:z-m*k,y1:s.y}); }
      return [x,z,y];
    }
    // Espacio o el botón: trepa lo que hay delante y, si no hay nada, salta
    const alFrente=()=>{ const quieto=!(S.v>.1), a=(S.tercera?S.rum:C.yaw)*G, ux=quieto?Math.sin(a):S.dx, uz=quieto?-Math.cos(a):S.dz, x=C.x*1000, z=C.z*1000, y=S.y*1000; return SOL.pared(x,z,ux,uz,y,RP+(S.hondo>.8?1.3:.65)) || (S.tercera ? SOL.pared(x,z,Math.sin(C.yaw*G),-Math.cos(C.yaw*G),y,RP+.65) : null); };
    function salta() {
      if (modo!=='calle' || viaje || saliendo) return; ayudaFuera(); if (S.paso!=='pie') { avisa('Para saltar o subir a un techo cambia a «A pie».',2000); return; } if (S.trepa) { if (S.trepa.k===undefined) { S.trepa=null; S.aire=true; S.vy=0; S.meta=null; marcas(); } return; } if (S.aire) return;
      S.sabe=true; const q=alFrente(); if (q) { empiezaTrepa(q,C.x*1000,C.z*1000,S.y*1000); return; } S.aire=true; S.vy=S.hondo>.8?2.6:4.35; S.recorre=false; marcas();
    }
    // cámara en tercera persona: detrás y algo por encima; se acorta si hay algo sólido o el terreno en medio
    const TER={pie:[3.9,1.12],bici:[4.9,1.02],auto:[8.8,1.18]};
    function camaraTercera(dt,fx,fz) {
      const [L0,alza]=TER[S.paso], quiere=L0*S.zoom, cp=Math.cos(C.pit*G), sp=Math.sin(C.pit*G), ox=C.x, oz=C.z, oy=S.y+(alza+Math.max(0,(S.hondo||0)-(S.agua!==undefined||S.y<-.0004?.45:1.2)))/1000, h=SOL.rayo(ox*1000,oy*1000,oz*1000,-fx*cp,-sp,-fz*cp,quiere+.32); const L=h ? Math.max(.35,h.t-.32) : quiere;
      S.brazo=S.brazo===undefined ? L : S.brazo+(L-S.brazo)*baja(dt,L<S.brazo?.05:.45); if (S.brazo>L) S.brazo=Math.max(L,S.brazo-(S.brazo-L)*.6); const q=S.brazo; let x=ox-fx*cp*q/1000, z=oz-fz*cp*q/1000, y=oy-sp*q/1000+q*.045/1000; const s=Math.max(sue(x,z),S.hondo>.05 && S.agua===undefined ? S.y+S.hondo/1000 : 0,S.agua!==undefined ? S.agua/1000 : 0)+.00034; S.sube=(S.sube||0)+((y<s?s-y:0)-(S.sube||0))*baja(dt,.10); y=Math.max(y+S.sube,s-.00012); if (q>.6) { const m=SOL.mueve(x*1000,z*1000,0,0,y*1000-.16,.24,.34,0); if (m.c && Math.hypot(m.x-x*1000,m.z-z*1000)<.6) { x=m.x/1000; z=m.z/1000; } } return [x,y,z];
    }
    function recorre() { S.recorre=!S.recorre; S.meta=null; S.rumbo=S.tercera && Math.abs(giro(C.yaw-S.rum))<100 || S.paso==='pie' ? C.yaw : S.rum; S.mem={}; marcas(); ayudaFuera(); }
    function toca(px,py) {
      if (modo==='dron') { const r=rayo(px,py,6); if (r && !r.pared) { D.auto={tipo:'punto',x:r.x,z:r.z}; marcas(); } return; }
      const f=S.sobre||S.aire||S.trepa ? null : flechaEn(px,py); if (f) { const o={x:C.x*1000,z:C.z*1000}; let y=f.yaw, n=0; const mem={R:7}; for (;n<17;n+=3) { const s=sigueVia(o.x,o.z,y,3,mem); if (!s) break; const L=Math.hypot(s.dx,s.dz)||1, k=Math.min(L,3); o.x+=s.dx/L*k; o.z+=s.dz/L*k; y=s.yaw; } S.meta={x:o.x,z:o.z,via:true}; S.giroA=giro(y); S.recorre=false; marcas(); return; }
      const r=rayo(px,py,.26); if (!r) return; let x=r.x*1000, z=r.z*1000; S.recorre=false; if (r.s && !r.s.fino) { // un techo o una pared: camina hasta ahí y sube
        const s=r.s, arriba=r.techo && Math.abs(r.y*1000-S.y*1000)<1.2; if (S.paso!=='pie') { avisa('Para subir a un techo cambia a «A pie».',2000); return; } if (!r.techo) { if (s.c) { x=s.c[0]; z=s.c[1]; } else { const q=SOL.lado(s.p,x,z); x-=q.nx*1.1; z-=q.nz*1.1; } } S.meta={x,z,sube:arriba?null:s}; if (!arriba) { const n=SOL.nombre(s); avisa('Sube: '+n.n,1600); } marcas(); return; }
      const v=via(x,z,6), enVia=v && v.d<v.t.a/2+1.2; if (enVia) { x=v.x; z=v.z; } S.meta={x,z,via:Boolean(enVia && !S.sobre && via(C.x*1000,C.z*1000,6))}; marcas();
    }

    // ---- guías sobre el suelo: flechas de avance, anillo del puntero y calles resaltadas
    const guias=new T.Group(); guias.visible=false; scene.add(guias); const mk=(g,c,o,orden,x={})=>{ const m=new T.Mesh(g,new T.MeshBasicMaterial({color:c,transparent:true,opacity:o,depthWrite:false,side:T.DoubleSide,fog:false,...x})); m.layers.set(5); m.renderOrder=orden; m.frustumCulled=false; return m; };
    const forma=k=>{ const s=new T.Shape(); s.moveTo(0,.52+k); s.lineTo(.62+k*1.2,-.10-k*.1); s.lineTo(.62+k*1.2,-.44-k*1.6); s.lineTo(0,.16-k*1.5); s.lineTo(-.62-k*1.2,-.44-k*1.6); s.lineTo(-.62-k*1.2,-.10-k*.1); s.closePath(); const g=new T.ShapeBufferGeometry(s); g.rotateX(-Math.PI/2); return g; }, gA=forma(0), gB=forma(.07);
    const flechas=Array.from({length:6},()=>{ const o=new T.Group(), b=mk(gB,0x06212b,.55,50), a=mk(gA,0xffffff,.92,51); o.add(b,a); o.a=a; o.visible=false; guias.add(o); return o; }), anillo=new T.Group(); { const g1=new T.RingBufferGeometry(.66,1,48), g2=new T.CircleBufferGeometry(.66,40); g1.rotateX(-Math.PI/2); g2.rotateX(-Math.PI/2); anillo.add(mk(g1,0xffffff,.9,49,{depthTest:false}),mk(g2,0x94e6dc,.24,48,{depthTest:false})); anillo.visible=false; guias.add(anillo); }
    let flechasT=0, flechasP=[1e9,0];
    function ponFlechas(now) {
      const vis=modo==='calle' && !viaje && !saliendo && !S.sobre && !S.aire && !S.trepa; if (!vis) { for (const f of flechas) f.visible=false; return; }
      const x=C.x*1000, z=C.z*1000; if (now-flechasT>280 || Math.hypot(x-flechasP[0],z-flechasP[1])>1.2) { flechasT=now; flechasP=[x,z]; const l=[]; porCalles(x,z,6.5,(t,d,px,pz,tx,tz,i,f)=>{ for (const s of [1,-1]) { const q=t.q, tope=s>0 ? i>=q.length-2&&f>.98 : i<=2&&f<.02; if (tope) continue; const y=Math.atan2(tx*s,-tz*s)/G, p=d+(t.t>=5&&t.t!==8?.8:0), v=l.find(o=>Math.abs(giro(o.yaw-y))<34); if (!v) l.push({yaw:y,p}); else if (p<v.p) { v.yaw=y; v.p=p; } } }); l.sort((a,b)=>a.p-b.p); flechas.forEach((f,i)=>{ f.dato=l[i]||null; }); }
      const RF=S.tercera ? {pie:[1.12,1.5],bici:[2.7,2.3],auto:[17,5.2]}[S.paso] : [5.2,5.2], enc=apunta && !agarre ? flechaEn(...apunta) : null; for (const f of flechas) { const d=f.dato; f.visible=Boolean(d); if (!d) continue; const gd=Math.abs(giro(d.yaw-C.yaw)), fre=gd<32, r=RF[fre?0:1]; if (S.tercera && gd>132) { f.visible=false; continue; } const X=C.x+Math.sin(d.yaw*G)*r/1000, Z=C.z-Math.cos(d.yaw*G)*r/1000; f.position.set(X,Math.max(S.y,sue(X,Z)+.00012)+.00008,Z); f.rotation.y=-d.yaw*G; const k=(enc===d?1.15:1)*(!S.tercera ? 1.18 : S.paso==='pie' ? .62 : S.paso==='bici' ? .80 : fre ? 2.1 : 1.25); f.scale.setScalar(.001*k); f.a.material.color.setHex(enc===d?0xffd88d:0xffffff); }
    }
    const pv3=new T.Vector3(); function flechaEn(px,py) { let b=null, m=44; for (const f of flechas) if (f.visible && f.dato) { pv3.copy(f.position).project(camera); if (pv3.z>1) continue; const d=Math.hypot((pv3.x*.5+.5)*innerWidth-px,((.5-pv3.y*.5)*innerHeight-py)*1.5); if (d<m) { m=d; b=f.dato; } } return b; }
    // calles resaltadas al elegir dónde bajar
    let azul=null; function calleAzul() { if (azul) return azul; const p=[], n=[], s=[], ix=[]; for (const {q,a} of tramos()) { let b0=-1; for (let i=0;i<q.length;i+=2) { if (i && i<q.length-2 && Math.hypot(q[i]-q[i-2],q[i+1]-q[i-1])<6 && i%4) continue; const a0=Math.max(0,i-2), a1=Math.min(q.length-2,i+2), dx=q[a1]-q[a0], dz=q[a1+1]-q[a0+1], L=Math.hypot(dx,dz)||1, y=Math.max(0,ground(q[i]/1000,q[i+1]/1000))+.0006, b=p.length/3; for (const l of [1,-1]) { p.push(q[i]/1000,y,q[i+1]/1000); n.push(-dz/L,dx/L); s.push(l,a/2+.8); } if (b0>=0) ix.push(b0,b0+1,b,b,b0+1,b+1); b0=b; } }
      const g=new T.BufferGeometry(); g.setAttribute('position',new T.Float32BufferAttribute(p,3)); g.setAttribute('aN',new T.Float32BufferAttribute(n,2)); g.setAttribute('aS',new T.Float32BufferAttribute(s,2)); g.setIndex(ix); azul=new T.Mesh(g,new T.ShaderMaterial({uniforms:{uMin:{value:2.6},uFoc:{value:1},uExa:{value:1},uCol:{value:new T.Color(0x4cc3ff)},uOp:{value:.88}},vertexShader:GLSL_REAL['guia.vert'],fragmentShader:GLSL_REAL['guia.frag'],transparent:true,depthWrite:false,side:T.DoubleSide})); azul.layers.set(5); azul.renderOrder=44; azul.frustumCulled=false; azul.visible=false; scene.add(azul); return azul; }

    // ---- elegir el sitio: arrastrar la figura o tocar el mapa
    const mun=$('vMuneco'), boton=$('irTerreno'); let punto=null, arrastre=null;
    function abreElige() { if (modo!=='mapa') return; SOL.prepara(); openToolPanel(null); cancelFlight(); updateFollow(false); fly=null; modo='elige'; calleAzul().visible=true; document.body.classList.add('v-elige'); $('vElige').hidden=false; boton.setAttribute('aria-pressed','true'); guias.visible=true; mun.hidden=false; textoElige(null); }
    function cierraElige() { modo='mapa'; if (azul) azul.visible=false; document.body.classList.remove('v-elige'); $('vElige').hidden=true; boton.setAttribute('aria-pressed','false'); anillo.visible=false; guias.visible=false; mun.hidden=true; punto=null; arrastre=null; }
    function textoElige(p) { $('vEligeTexto').textContent=!p ? 'Toca una vía o un techo, o suelta ahí la figura, para bajar a pie.' : p.s ? (q=>'Sobre '+q.n+(q.m?' · '+q.m:''))(SOL.nombre(p.s)) : p.v ? (p.v.t.n||TIPO[p.v.t.t])+' · '+PISO[p.v.t.s] : p.mar ? 'Eso es mar. Elige un punto en tierra.' : (SUELO[REAL.suelo?.(p.x,p.z)||0]||'Terreno')+', sin vía cerca. También puedes bajar aquí.'; }
    function apuntaMapa(px,py) { const r=rayo(px,py,400); if (!r) { punto=null; textoElige(null); return; } if (r.s && r.techo && !r.s.fino && r.t*1000*2*Math.tan(camera.fov*G/2)/innerHeight<.42) { punto={x:r.x,z:r.z,y:r.y,s:r.s,t:r.t}; textoElige(punto); return; } const R=lim(r.t*1000*2*Math.tan(camera.fov*G/2)/innerHeight*26,14,2600), v=via(r.x*1000,r.z*1000,R), x=v?v.x/1000:r.x, z=v?v.z/1000:r.z; punto={x,z,v,t:r.t,mar:!v && ground(r.x,r.z)<=0}; textoElige(punto); }
    function ponElige() { if (apunta) { apuntaMapa(...apunta); mun.style.transform='translate('+apunta[0]+'px,'+apunta[1]+'px)'; mun.classList.toggle('lejos',!punto||punto.mar); } anillo.visible=Boolean(punto && !punto.mar); if (anillo.visible) { const s=punto.t*2*Math.tan(camera.fov*G/2)/innerHeight*15; anillo.position.set(punto.x,punto.s?punto.y+.0002:sue(punto.x,punto.z)+.0004,punto.z); anillo.scale.setScalar(s); } const u=azul.material.uniforms; u.uExa.value=exaggeration; u.uFoc.value=2*Math.tan(camera.fov*G/2)/innerHeight*1000; }
    function elegido(px,py) { apuntaMapa(px,py); if (!punto || punto.mar) return; const {x,z}=punto, d=controls.target.clone().sub(camera.position); calle(x,z,Math.atan2(d.x,-d.z)/G,false,30,Boolean(punto.s)); }
    boton.addEventListener('pointerdown',e=>{ if (e.button) return; arrastre={x:e.clientX,y:e.clientY,id:e.pointerId,va:false}; boton.setPointerCapture(e.pointerId); });
    boton.addEventListener('pointermove',e=>{ if (!arrastre || e.pointerId!==arrastre.id) return; if (!arrastre.va && Math.hypot(e.clientX-arrastre.x,e.clientY-arrastre.y)>8) { const a=arrastre; if (modo==='mapa') abreElige(); arrastre=a; arrastre.va=true; } if (arrastre?.va) apunta=[e.clientX,e.clientY]; });
    boton.addEventListener('pointerup',e=>{ const a=arrastre; arrastre=null; if (a?.va) { sinClic=true; setTimeout(()=>{ sinClic=false; },60); if (document.elementFromPoint(e.clientX,e.clientY)?.closest('#nav,#timelineBar')) cierraElige(); else elegido(e.clientX,e.clientY); } }); boton.addEventListener('pointercancel',()=>{ if (arrastre?.va) cierraElige(); arrastre=null; }); let sinClic=false;
    boton.addEventListener('click',()=>{ if (sinClic) return; if (modo==='elige') cierraElige(); else { apunta=null; abreElige(); mun.hidden=true; } }); let baja0=null; lienzo.addEventListener('pointermove',e=>{ if (modo!=='elige' || arrastre?.va) return; apunta=[e.clientX,e.clientY]; mun.hidden=false; },true); lienzo.addEventListener('pointerdown',e=>{ if (modo==='elige') { baja0=[e.clientX,e.clientY]; apunta=baja0; } },true); lienzo.addEventListener('pointerup',e=>{ if (modo!=='elige' || !baja0) return; const q=Math.hypot(e.clientX-baja0[0],e.clientY-baja0[1])<9; baja0=null; if (q) { e.stopImmediatePropagation(); elegido(e.clientX,e.clientY); } },true); lienzo.addEventListener('pointerleave',()=>{ if (modo==='elige' && !arrastre?.va) { apunta=null; mun.hidden=true; } }); $('vEligeNo').addEventListener('click',cierraElige);
    // el dron despega donde se está mirando; con la isla entera a la vista, sobre el primer lugar de la lista
    $('irDron').addEventListener('click',()=>{ if (modo==='elige') cierraElige(); if (modo!=='mapa') return; const d=camera.position.distanceTo(controls.target), t=controls.target, dir=t.clone().sub(camera.position), y=Math.atan2(dir.x,-dir.z)/G; if (d<7 || !LUG.length) dron(t.x-Math.sin(y*G)*Math.min(.06,d*.2),t.z+Math.cos(y*G)*Math.min(.06,d*.2),lim(d*60,28,140),y); else { let b=LUG[0], m=1e18; for (const l of LUG) { const q=(l.x/1000-t.x)**2+(l.z/1000-t.z)**2; if (q<m) { m=q; b=l; } } if (Math.sqrt(m)>5) b=LUG[0]; dron(b.x/1000,b.z/1000,b.h,b.r); } });

    // ---- señales del SAT cerca de la cámara
    const senal=new Map(); function pintaSenal(c,d,s) { const x=c.getContext('2d'), k=s?.k??0, col=COLOR_ESTADO[k]; x.clearRect(0,0,320,512); x.fillStyle='#8b9290'; x.fillRect(306,490,14,22); const r=(a,b,w,h,q)=>{ x.beginPath(); x.moveTo(a+q,b); x.arcTo(a+w,b,a+w,b+h,q); x.arcTo(a+w,b+h,a,b+h,q); x.arcTo(a,b+h,a,b,q); x.arcTo(a,b,a+w,b,q); x.closePath(); }; r(0,0,256,384,26); x.fillStyle='#f3f6f4'; x.fill(); r(9,9,238,366,19); x.fillStyle='#0d2f3b'; x.fill(); r(18,18,220,150,13); x.fillStyle=col; x.fill(); x.strokeStyle='#08232d'; x.lineWidth=11; x.lineCap='round'; for (let i=0;i<3;i++) { const y=62+i*30; x.beginPath(); for (let a=0;a<=160;a+=8) { const Y=y+Math.sin(a/160*Math.PI*3)*9; a?x.lineTo(48+a,Y):x.moveTo(48,Y); } x.stroke(); } const t=(v,y,f,cc='#fff')=>{ x.font=f+' '+CSS_FONT; x.textAlign='center'; x.fillStyle=cc; x.fillText(v,128,y,216); }; t(s?ESTADOS[k]:'Sin datos',216,'700 38px',col); t(s && s.h>.005 ? 'Calado '+dec(s.h,2)+' m' : 'Cauce sin agua',258,'600 25px'); t(s && s.q>.004 ? dec(s.q,s.q<10?2:0)+' m³/s' : 'Cruce de vía y río',294,'500 23px','#c9dee1'); t(d.id,346,'600 23px','#ffd88d');
      for (let i=0;i<20;i++) { x.fillStyle=i%2?'#f5f5f0':'#c8352b'; x.fillRect(262,512-(i+1)*25.6,38,25.6); } x.fillStyle='#10262e'; x.font='700 17px '+CSS_FONT; x.textAlign='center'; for (const m of [.5,1,1.5]) { x.fillStyle='#fff'; x.fillRect(262,512-m*256-11,38,21); x.fillStyle='#10262e'; x.fillText(dec(m,1),281,512-m*256+6); } }
    function ponSenales() { if (!route) { V.senales=[]; return; } const l=route.cruces.map((c,i)=>({c,i,d:Math.hypot(c.x-C.x*1000,c.z-C.z*1000)})).filter(o=>o.d<480).sort((a,b)=>a.d-b.d).slice(0,9); V.senales=l.map(({c,i})=>{ let s=senal.get(c.id+c.x); if (!s) { const v=via(c.x,c.z,25), tx=v?v.tx:1, tz=v?v.tz:0, b=(v?v.t.a/2:2)+1.05, x=((v?v.x:c.x)-tz*b)/1000, z=((v?v.z:c.z)+tx*b)/1000; senal.set(c.id+c.x,s={id:c.id,x,z,g:Math.atan2(tx,tz)}); if (!SOL['s'+c.id]) { SOL['s'+c.id]=1; SOL.mete({y:Math.max(0,ground(x,z)),h0:-1,h1:3,c:[x*1000,z*1000],r:.07,fino:1}); } } const e=estadoCruces[i]; return {id:s.id,x:s.x,z:s.z,y:sue(s.x,s.z),g:s.g,estado:e?.k??-1,dato:(e?.h||0).toFixed(2)+(e?.q||0).toFixed(2),pinta:q=>pintaSenal(q,c,e)}; }); }

    // ---- cámara del cuadro
    let dtC=.016; function ponCamara() {
      const h=Math.max(.0004,C.y-sue(C.x,C.z)); V.agl=h; const p=camera.position; let x=C.x, y=C.y, z=C.z; const fx=Math.sin(C.yaw*G), fz=-Math.cos(C.yaw*G);
      if (modo==='dron' && D.tercera && !viaje) { const L=.0040, cp=Math.cos(C.pit*G), sp=Math.sin(C.pit*G); V.dron={x:C.x,y:C.y,z:C.z,yaw:C.yaw,pit:lim(-(D.vx*fx+D.vz*fz)*.9,-16,16),rol:C.rol*1.6,esc:2.3}; x-=fx*cp*L; z-=fz*cp*L; y=Math.max(y-sp*L+.00052,sue(x,z)+.0012); } else V.dron=null;
      if (modo==='calle' && S.tercera && !viaje) [x,y,z]=camaraTercera(dtC,fx,fz);
      p.set(x,y,z); camera.rotation.order='YXZ'; camera.rotation.set(C.pit*G,-C.yaw*G,-C.rol*G*(D.tercera&&modo==='dron'?.25:1)); if (Math.abs(camera.fov-C.fov)>.005) { camera.fov=C.fov; camera.updateProjectionMatrix(); }
      near=modo==="calle" && !viaje ? .0002 : D.tercera ? .0011 : lim(h*.10,.0011,1.2); const r=modo==='calle' && !viaje ? .030 : lim(h*1.9,.030,90), cp=Math.cos(C.pit*G); controls.target.set(x+fx*cp*r,y+Math.sin(C.pit*G)*r,z+fz*cp*r);
      V.sombra=modo==='calle' && !viaje ? .075 : lim(h*2.4,.085,2.2); const f=V.sombra*.62; V.foco?.set(x+fx*f,sue(x+fx*f,z+fz*f),z+fz*f);
    }
    function cuadro(now) {
      const dt=lim((now-tPrev)/1000,0,.09); tPrev=now; dtC=dt; if (modo==='mapa') return false; if (modo==='elige') { ponElige(); return false; }
      if (viaje) pasoViaje(dt); else if (!saliendo) { if (modo==='dron') pasoDron(dt); else pasoCalle(dt); }
      ponCamara(); ponFigura(dt); suenaAqui(now,dt); guias.visible=modo==='calle'; ponFlechas(now); if (modo==='calle' && apunta && !agarre && !viaje && !(flechas.some(f=>f.visible && f.a.material.color.getHex()===0xffd88d))) { const r=rayo(...apunta,.12); anillo.visible=Boolean(r && !r.pared && r.t>.0022); if (anillo.visible) { anillo.position.set(r.x,r.s?r.y+.00010:Math.max(sue(r.x,r.z),0)+.00016,r.z); anillo.scale.setScalar(lim(r.t*.030,.00020,.0011)); } } else anillo.visible=false;
      const L=localMeteo?.rain, mm=L?.length ? L.reduce((a,b)=>a+b,0)/L.length : 0; V.lluvia=mm>.05 ? lim(Math.sqrt(mm/10),.10,1) : 0; V.vel=modo==='calle' ? [Math.sin(S.rum*G)*S.v/1000,0,-Math.cos(S.rum*G)*S.v/1000] : [D.vx/1000,0,D.vz/1000]; if (now-tLugar>420) { tLugar=now; ponSenales(); } if (now-tHud>110) { tHud=now; tablero(now); } if (now-tMini>(compactWeather.matches?66:40)) { tMini=now; mini(); brujula(); } return true;
    }

    // ---- tablero
    const pone=(id,t)=>{ const e=$(id); if (e.textContent!==t) e.textContent=t; };
    // lo que la figura necesita saber del recorrido; la altura del suelo sale de la misma función que pisa la cámara
    const FREC={t:0}; function ponFigura(dt) {
      const on=(modo==='calle') && !viaje && !saliendo; if (!on) { V.figura=null; FIGURAS.pon(null); return; }
      const e=ejes(), f=V.figura={paso:S.paso,x:C.x,y:S.y,z:C.z,rum:S.rum,v:S.v,anda:S.anda||0,dir:S.dir,gr:S.gr||0,ac:S.ac||0,mira:giro(C.yaw-S.rum),ver:S.tercera && S.brazo>.95,tercera:S.tercera,trepa:S.trepa,aire:S.aire?S.vy:null,cae:S.cae||0,alt:(a,b)=>SOL.suelo(a*1000,b*1000,S.y*1000,S.paso==='pie'?PP:RUEDA[S.paso].paso+.12,S.paso==='pie'?apoyo(a*1000,b*1000):undefined).y/1000,aspero:S.firme?.25:1,freno:S.paso==='auto' && (S.v>.6 && (e.av<0 || (S.ac||0)<-2.2) || Math.abs(S.v)<.05),pedalea:S.v>.2 && (S.ac||0)>-.8,fuerza:lim((S.ac||0)/2,0,1)}; FIGURAS.pon(f,dt);
    }
    // ---- sonido: qué hay alrededor (orilla más cercana, vegetación, viento, lluvia) y qué hace quien se mueve
    const ORI={d:5000,pan:0,mar:false,dir:0,t:-1e9}, RAD=[12,25,45,75,120,190,300,480,760,1200,1900,3000];
    function orilla(now) { if (now-ORI.t<450) return; ORI.t=now; const x=C.x*1000, z=C.z*1000, a=CARTA.tierra(x,z); let sx=0, sz=0, d=5000; for (let k=0;k<RAD.length && d===5000;k++) { let n=0; for (let i=0;i<20;i++) { const an=i/20*2*Math.PI, r=RAD[k]; if (CARTA.tierra(x+Math.sin(an)*r,z-Math.cos(an)*r)!==a) { sx+=Math.sin(an); sz-=Math.cos(an); n++; } } if (n) d=mez(k?RAD[k-1]:0,RAD[k],.55); } ORI.d=d; ORI.mar=!a; if (sx||sz) ORI.dir=Math.atan2(sx,-sz)/G; }
    let vyS=0, yS=0; function suenaAqui(now,dt) {
      const on=(modo==='dron'||modo==='calle') && !saliendo; if (!on) { SONIDO.paso(null,dt); return; } if (SONIDO.estado===2 && !SONIDO.ctx) return; orilla(now); const am=REAL.ambiente?.()||{}, hora=REAL.hora??12, y=C.y*1000, h=modo==='dron'?Math.max(0,(C.y-sue(C.x,C.z))*1000):0; vyS+=(lim((y-yS)/Math.max(dt,.004),-40,40)-vyS)*baja(dt,.3); yS=y;
      SONIDO.paso({modo,paso:S.paso,v:modo==='dron'?(viaje?25:Math.hypot(D.vx,D.vz)):S.v,vy:vyS,ac:S.ac||0,h,viento:am.viento??14,lluvia:V.lluvia||0,noche:am.noche??(hora<5.8||hora>18.4?1:0),hora,veg:REAL.suelo?.(C.x,C.z)||0,suelo:S.suelo,costa:{d:ORI.d,mar:ORI.mar,pan:Math.sin((ORI.dir-C.yaw)*G)*.7*lim(ORI.d/40,.2,1)},hondo:S.hondo||0,fase:FIGURAS.E.fase,ojos:!S.tercera,pedalea:Math.abs(S.v)>.2 && (S.ac||0)>-.8 && (ejes().av>0||S.recorre||Boolean(S.meta))},dt);
    }
    const NSON=['Sonido ambiente activado. Toca para bajarlo (N)','Sonido ambiente bajo. Toca para apagarlo (N)','Sonido apagado. Toca para activarlo (N)']; function sonido(n) { const v=SONIDO.cambia(n), b=$('vSonido'); b.dataset.n=v; b.title=NSON[v]; b.setAttribute('aria-label',NSON[v]); b.lastElementChild.textContent=['Sonido','Bajo','Callado'][v]; }
    let ficha='', tFicha=0; function tablero(now) {
      const x=C.x, z=C.z, h=(C.y-sue(x,z))*1000, m=Math.max(0,ground(x,z))*1000; const v=via(x*1000,z*1000,modo==='calle'?9:Math.max(26,h*.5)), l=lugarDe(x,z), suelo=ground(x,z)<=0 ? 'Mar' : SUELO[REAL.suelo?.(x,z)||0]||'Terreno'; S.firme=Boolean(v && v.d<v.t.a/2+.6 && v.t.s<3); S.suelo=v && v.d<v.t.a/2+.6 ? PISO[v.t.s] : suelo; const so=modo==='calle' && (S.trepa?S.trepa.s:S.sobre), en=so && SOL.nombre(so), alto=S.y*1000-sue(x,z)*1000; if (en) S.suelo=en.sue; { const b=$('vTrepa'), t=S.trepa?2:alFrente()?1:0; b.style.display=S.paso==='pie'?'':'none'; if (modo==='calle' && b.dataset.t!==String(t)) { b.dataset.t=t; b.lastElementChild.textContent=['Saltar','Subir','Soltar'][t]; } } const may=t=>t[0].toUpperCase()+t.slice(1), tit=en ? (S.trepa?'Trepando: ':en.casa&&!en.parte?(/^(Cubierta|Techo)/.test(en.n)?'':'Techo de '):'')+(en.casa&&!en.parte&&!S.trepa?en.n:may(en.parte||en.n)) : v ? may(v.t.n||TIPO[v.t.t]) : suelo, det=en ? [en.m?may(en.m):en.t,dec(Math.max(0,alto),1)+' m sobre el suelo'].filter(Boolean).join(' · ') : v ? (v.t.n?TIPO[v.t.t]+' · '+PISO[v.t.s]:may(PISO[v.t.s]))+' · '+dec(v.t.a,v.t.a%1?1:0)+' m de ancho' : 'Sin vía cerca'; if (tit+det!==ficha && now-tFicha>350) { ficha=tit+det; tFicha=now; pone('vLugar',tit); pone('vDetalle',det); } pone('vModo',(modo==='dron'?'Dron sobre ':PASO[S.paso][1]+', ')+(modo==='dron'?(l&&l.d<260?l.n+', '+cfg.nombre:cfg.nombre+(l?' · '+metros(l.d)+' de '+l.n:'')):cercaDe(l))); pone('vCoord',coordenadas(x,z)+(modo==='calle'?' · '+dec(m)+' msnm · '+(S.paso==='pie' ? 'mira al '+hacia(C.yaw) : dec(Math.abs(S.v)*3.6)+' km/h · '+rumbo(S.rum)):''));
      if (modo==='dron') { const vl=viaje?0:Math.hypot(D.vx,D.vz), y=((C.yaw%360)+360)%360; pone('vAlt',dec(h,h<10?1:0)+' m'); pone('vMsnm',dec(m+h)+' msnm'); pone('vVel',dec(vl,1)+' m/s'); pone('vVelK',dec(vl*3.6,0)+' km/h'); pone('vRum',String(Math.round(y)%360).padStart(3,'0')+'° '+rumbo(y)); pone('vRumT','al '+hacia(y)); const e=ejes(), ps=[['vPalI',e.gi,D.facil?-e.av:-e.al],['vPalD',e.la,-e.av]]; $('vSube').classList.toggle('va',e.al>0); $('vBaja').classList.toggle('va',e.al<0); for (const [id,a,b] of ps) $(id).lastElementChild.style.transform='translate('+(a*36)+'%,'+(b*36)*1.0+'%)'.replace('%,','%,'); }
      // agua
      const c0=calado(x,z), d=modo==='calle' && S.y*1000>sue(x,z)*1000+c0+.02 ? 0 : c0, e=$('vNivelA'), n=lim(d/1.7,0,1)*70; e.style.transform='translateY('+(-n)+'px)'; $('vNivelL').style.transform='translateY('+(-n)+'px)'; $('vNivelL').style.opacity=n>1?1:0; pone('vCalado',d>.03 ? dec(d,2)+' m de agua' : 'Seco aquí'); pone('vCaladoT',d>.03 ? CUERPO.find(([t])=>d<=t)[1]+' de una persona de 1,70 m'+(modo==='calle' && d>1.05 ? '. La vista flota sobre el agua.' : '') : agua && (agua.hay[0]||agua.hay[1]) ? 'El agua del modelo no llega a este punto.' : 'El modelo no saca agua del cauce en este momento.'); const u=$('weatherHour').getAttribute('aria-valuetext')||'Sin datos de lluvia'; pone('vMomento',u); pone('vCuenca',route?.basin?.name||''); if ($('vEscenario').value!==$('gEscenario').value) $('vEscenario').value=$('gEscenario').value; $('vAtras').disabled=weatherIndex<=0; $('vSigue').disabled=weatherIndex>=weatherSeries.length-1;
      let b=null, q=1e9; route?.cruces.forEach((c,i)=>{ const w=Math.hypot(c.x-x*1000,c.z-z*1000); if (w<q) { q=w; b=i; } }); const bt=$('vCruce'); bt.hidden=b===null||q>3000; if (!bt.hidden) { const s=estadoCruces[b], t=route.cruces[b].id+' · a '+metros(q), k=s?ESTADOS[s.k]:'Sin datos'; if (bt.dataset.t!==t+k) { bt.dataset.t=t+k; bt.innerHTML='Cruce más próximo: <em style="color:'+COLOR_ESTADO[s?.k??0]+'">'+k+'</em><br>'+t; bt.dataset.i=b; } }
    }
    // brújula de cinta
    const bru=$('vBrujula'), bx=bru.getContext('2d'); function brujula() { const w=bru.clientWidth, h=bru.clientHeight; if (!w) return; const k=Math.min(2,devicePixelRatio||1); if (bru.width!==Math.round(w*k)) { bru.width=Math.round(w*k); bru.height=Math.round(h*k); } bx.setTransform(k,0,0,k,0,0); bx.clearRect(0,0,w,h); const g=2.55, m=w/2; bx.textAlign='center'; for (let a=Math.ceil((C.yaw-m/g)/5)*5;a<=C.yaw+m/g;a+=5) { const x=m+(a-C.yaw)*g, al=lim(1-Math.pow(Math.abs(x-m)/m,3),0,1), q=((a%360)+360)%360, card=q%45===0; bx.globalAlpha=al; bx.strokeStyle='#04181f'; bx.lineWidth=3; bx.beginPath(); bx.moveTo(x,card?22:q%15===0?25:28); bx.lineTo(x,34); bx.stroke(); bx.strokeStyle=card?'#ffd88d':'#e8f5f5'; bx.lineWidth=1.3; bx.stroke(); if (card || q%15===0 && g>2) { const t=card?ROSA[q/45]:String(q); bx.font=(card?'700 14px ':'500 10.5px ')+CSS_FONT; bx.lineWidth=3; bx.strokeStyle='#04181fcc'; bx.strokeText(t,x,card?15:16); bx.fillStyle=card?'#ffd88d':'#e8f5f5'; bx.fillText(t,x,card?15:16); } } bx.globalAlpha=1; bx.fillStyle='#fff'; bx.beginPath(); bx.moveTo(m-5,38); bx.lineTo(m+5,38); bx.lineTo(m,31); bx.fill(); }
    // ---- minimapa: carta topográfica 2D con la cartografía de la isla (relieve del modelo de elevación, curvas cada 10 m, ríos, lagunas, vías y casas).
    // Se pinta por teselas fijas al terreno, poco a poco y sin frenar el vuelo; encima van, en vivo, la cuadrícula UTM, los nombres, la cuenca activa y quien se mueve.
    const mc=$('vMini').querySelector('canvas'), mx=mc.getContext('2d'), cajaMini=$('vMini'); let mR=400, mZ=lim(Number(lee1('minimapa'))||1,.2,8);
    const CARTA=(()=>{
      const N=256, PAD=2, teselas=new Map(), mNiv=L=>.5*Math.pow(2,L/2), cel=width*1000/(grid.width-1), W5=width*500, D5=depth*500; let reloj=0, L0=null, regla=10;
      // tintas por altitud, de la costa a las cumbres
      const RAMPA=[[0,229,238,211],[25,220,233,195],[90,212,228,178],[200,232,236,186],[340,244,232,180],[520,240,212,158],[760,227,185,134],[1100,208,161,126],[1500,203,171,151],[1750,233,223,215]], LUT=new Float32Array(181*3);
      for (let i=0;i<181;i++) { const h=i*10; let a=0; while (a<RAMPA.length-2 && RAMPA[a+1][0]<h) a++; const p=RAMPA[a], q=RAMPA[a+1], t=lim((h-p[0])/(q[0]-p[0]),0,1); for (let c=0;c<3;c++) LUT[i*3+c]=mez(p[c+1],q[c+1],t); }
      const lona=(w,h=w)=>{ const c=document.createElement('canvas'); c.width=w; c.height=h; return c; };
      // máscara de costa de la isla (0 mar, 255 tierra) y su versión difusa para el tono del mar cercano
      let COSTA=null, HALO=null; function costa() {
        if (COSTA) return COSTA; let c=atlas.costa; if (!c) { const im=shoreline.image, w=im.width, h=im.height, q=lona(w,256).getContext('2d',{willReadFrequently:true}), o=new Uint8Array(w*h); for (let y=0;y<h;y+=256) { const n=Math.min(256,h-y); q.drawImage(im,0,y,w,n,0,0,w,n); const d=q.getImageData(0,0,w,n).data; for (let i=0,k=y*w;i<w*n*4;i+=4,k++) o[k]=d[i]; } c={o,w,h}; }
        const w=Math.max(32,Math.round(width*1000/90)), h=Math.max(32,Math.round(depth*1000/90)); let a=new Float32Array(w*h), b=new Float32Array(w*h); for (let j=0;j<h;j++) for (let i=0;i<w;i++) a[j*w+i]=c.o[Math.min(c.h-1,Math.floor((j+.5)/h*c.h))*c.w+Math.min(c.w-1,Math.floor((i+.5)/w*c.w))]>127?1:0;
        const r=3, pasa=(s,d,dx)=>{ for (let j=0;j<h;j++) for (let i=0;i<w;i++) { let t=0; for (let k=-r;k<=r;k++) t+=dx ? s[j*w+lim(i+k,0,w-1)] : s[lim(j+k,0,h-1)*w+i]; d[j*w+i]=t/(2*r+1); } }; for (let v=0;v<2;v++) { pasa(a,b,1); pasa(b,a,0); } HALO={o:a,w,h}; return COSTA=c; }
      const bil=(c,x,z)=>{ const u=lim((x/W5*.5+.5)*c.w-.5,0,c.w-1.001), v=lim((z/D5*.5+.5)*c.h-.5,0,c.h-1.001), i=u|0, j=v|0, f=u-i, g=v-j, k=j*c.w+i, o=c.o; return (o[k]*(1-f)+o[k+1]*f)*(1-g)+(o[k+c.w]*(1-f)+o[k+c.w+1]*f)*g; };

      // ---- líneas de la cartografía (curvas y ríos), en trozos cortos dentro de una cuadrícula para dibujar solo los que tocan cada tesela
      const CU=2000, TRZ=24, fuentes=new Map(); let sello=0;
      function trocea(q,g,meter) { for (let i=0;i<q.length-2;i+=TRZ*2) { const f=Math.min(q.length,i+TRZ*2+2); let a=1e9,b=1e9,c=-1e9,d=-1e9; for (let k=i;k<f;k+=2) { const x=q[k], z=q[k+1]; if (x<a) a=x; if (x>c) c=x; if (z<b) b=z; if (z>d) d=z; } meter({q,i,f,g,a,b,c,d,v:0}); } }
      function fuente(capa) {
        let F=fuentes.get(capa); if (F) return F; const geo=atlas.geometry[capa], st=streams.get(capa); F={g:geo.groups.map(b=>parseFloat((b.style.parts.find(p=>p.line_width)||{}).line_width)||0),st,rej:new Map(),ts:null}; fuentes.set(capa,F);
        if (st) F.ts=st.tiles.map(t=>({t,l:null})); else geo.groups.forEach((b,g)=>b.shapes.forEach(q=>trocea(q,g,c=>{ for (let j=Math.floor(c.b/CU);j<=Math.floor(c.d/CU);j++) for (let i=Math.floor(c.a/CU);i<=Math.floor(c.c/CU);i++) { const k=clave(i,j); let l=F.rej.get(k); if (!l) F.rej.set(k,l=[]); l.push(c); } }))); return F;
      }
      function abre(F,o) { const {data,unit}=F.st, l=o.l=[]; for (const [g,ini,lar] of o.t.parts) { let k=ini; const fin=ini+lar; while (k<fin) { const n=data[k++], q=new Float32Array(n*2); let x=0, z=0; for (let j=0;j<n;j++) { x+=data[k++]; z+=data[k++]; q[j*2]=o.t.x*1000+x*unit; q[j*2+1]=o.t.z*1000+z*unit; } trocea(q,g,c=>l.push(c)); } } return l; }
      function* cerca(F,a,b,c,d) { // trozos que tocan el rectángulo, por lotes
        if (F.st) { const m=F.st.half*1000+40; for (const o of F.ts) { const x=o.t.x*1000, z=o.t.z*1000; if (x+m<a||x-m>c||z+m<b||z-m>d) continue; yield (o.l||abre(F,o)).filter(t=>t.c>=a&&t.a<=c&&t.d>=b&&t.b<=d); } return; }
        const s=++sello; let l=[]; for (let j=Math.floor(b/CU);j<=Math.floor(d/CU);j++) for (let i=Math.floor(a/CU);i<=Math.floor(c/CU);i++) { for (const t of F.rej.get(clave(i,j))||[]) if (t.v!==s) { t.v=s; if (t.c>=a&&t.a<=c&&t.d>=b&&t.b<=d) l.push(t); } if (l.length>500) { yield l; l=[]; } } yield l;
      }
      const cien=t=>t.k??(t.k=(()=>{ const m=t.i+Math.floor((t.f-t.i)/4)*2, h=ground(t.q[m]/1000,t.q[m+1]/1000)*1000; return Math.round(h/50)%2===0; })());
      const traza=(x,l,s)=>{ x.beginPath(); for (const t of l) { const q=t.q, f=t.f-2; x.moveTo(q[t.i],q[t.i+1]); for (let i=t.i+2*s;i<f;i+=2*s) x.lineTo(q[i],q[i+1]); x.lineTo(q[f],q[f+1]); } x.stroke(); };
      const VIAS=[['#d8432a',3.4,1],['#ef9136',2.9,1],['#f8cf57',2.4,1],['#ffffff',2.0,1],['#ffffff',1.7,1],['#f6f2e9',1.5,1],['#9c5a34',1.4,0,[5,2.6]],['#5b3b25',1.2,0,[1.6,2.4]],['#ffffff',1.9,1]]; let cajas=null;

      // ---- una tesela, de abajo hacia arriba; cada «yield» deja seguir al dron
      function* pinta(t,k) {
        const n=N*k+2*PAD, m=mNiv(t.L), p=m/k, X0=t.i*t.s-PAD*p, Z0=t.j*t.s-PAD*p, X1=X0+n*p, Z1=Z0+n*p, x=t.cv.getContext('2d'); let c=costa(), hayMar=false, hayTierra=false; yield;
        if (X0<-W5||X1>W5||Z0<-D5||Z1>D5) hayMar=true; { const o=HALO.o, w=HALO.w, h=HALO.h, i0=lim(Math.floor((X0/W5*.5+.5)*w)-1,0,w-1), i1=lim(Math.ceil((X1/W5*.5+.5)*w)+1,0,w-1), j0=lim(Math.floor((Z0/D5*.5+.5)*h)-1,0,h-1), j1=lim(Math.ceil((Z1/D5*.5+.5)*h)+1,0,h-1); for (let j=j0;j<=j1;j++) for (let i=i0;i<=i1;i++) { const v=o[j*w+i]; if (v<.999) hayMar=true; if (v>.001) hayTierra=true; } }
        if (hayMar) { // mar: más claro junto a la orilla
          const w=33, im=new ImageData(w,w); for (let j=0;j<w;j++) for (let i=0;i<w;i++) { const h=lim(bil(HALO,X0+(X1-X0)*i/32,Z0+(Z1-Z0)*j/32)*1.9,0,1), o=(j*w+i)*4; im.data[o]=mez(158,212,h); im.data[o+1]=mez(203,234,h); im.data[o+2]=mez(224,243,h); im.data[o+3]=255; } const q=lona(w); q.getContext('2d').putImageData(im,0,0); x.imageSmoothingQuality='high'; x.drawImage(q,.5,.5,32,32,0,0,n,n); }
        if (!hayTierra) { t.f=9; return; } yield;
        // relieve: tinta por altitud con sombra de ladera (sol del noroeste, como en las cartas)
        const q=lim(Math.pow(2,Math.floor(Math.log2(cel*.6/p))),1,8), w=Math.ceil(n/q)+2, e=Math.max(1,Math.round(cel*.8/(q*p))), a=w+2*e, H=new Float32Array(a*a), d=2*e*q*p, ze=1.7+.35*Math.max(0,Math.log2(d/(2*cel))); for (let j=0;j<a;j++) { for (let i=0;i<a;i++) { const h=ground((X0+(i-e)*q*p)/1000,(Z0+(j-e)*q*p)/1000)*1000; H[j*a+i]=h<0?0:h; } if (j%48===47) yield; }
        const im=new ImageData(w,w), o=im.data; for (let j=0;j<w;j++) for (let i=0;i<w;i++) { const r=(j+e)*a+i+e, h=H[r], gx=(H[r+e]-H[r-e])/d*ze, gz=(H[r+e*a]-H[r-e*a])/d*ze, s=(gx*.5+.7071+gz*.5)/Math.sqrt(1+gx*gx+gz*gz)/.7071, f=s<1 ? .42+.58*Math.pow(Math.max(0,s),1.15) : 1+(s-1)*.34, u=Math.min(179.9,h/10), g=u|0, v=u-g, b=(j*w+i)*4; for (let z=0;z<3;z++) { const l=mez(LUT[g*3+z],LUT[g*3+3+z],v)*f; o[b+z]=f<1 && z===2 ? l+(1-f)*22 : l; } o[b+3]=255; }
        const R=lona(w); R.getContext('2d').putImageData(im,0,0); let tierra=lona(n), y=tierra.getContext('2d'); y.imageSmoothingQuality='high'; y.drawImage(R,-q/2,-q/2,w*q,w*q); yield;
        if (hayMar) { // costa nítida: se recorta con la máscara de la isla
          const cob=new ImageData(n,n), lin=new ImageData(n,n); let ant=new Float32Array(n+1), act=new Float32Array(n+1); const fila=(j,f)=>{ const Z=Z0+(j+.5)*p; for (let i=0;i<=n;i++) { const X=X0+(i+.5)*p; f[i]=Math.abs(X)>W5||Math.abs(Z)>D5 ? -.5 : bil(c,X,Z)/255-.5; } }; fila(0,ant); for (let j=0;j<n;j++) { fila(j+1,act); for (let i=0;i<n;i++) { const v=ant[i], g=Math.hypot(ant[i+1]-v,act[i]-v), s=g>1e-5 ? v/g : v*1e5, b=(j*n+i)*4; cob.data[b+3]=lim(.5+s,0,1)*255; const l=lim(.55*k+.5-Math.abs(s),0,1); if (l) { lin.data[b]=28; lin.data[b+1]=104; lin.data[b+2]=148; lin.data[b+3]=l*255; } } [ant,act]=[act,ant]; if (j%96===95) yield; }
          const M=lona(n); M.getContext('2d').putImageData(cob,0,0); y.globalCompositeOperation='destination-in'; y.drawImage(M,0,0); x.drawImage(tierra,0,0); M.getContext('2d').putImageData(lin,0,0); x.drawImage(M,0,0); } else x.drawImage(tierra,0,0);
        tierra=null; t.f=1; yield; const g=1/p; x.setTransform(g,0,0,g,-X0*g,-Z0*g); x.lineJoin=x.lineCap='round'; const px=k*p, mar=6*px, B=[X0-mar,Z0-mar,X1+mar,Z1+mar], st=m<9?1:Math.ceil(m/11);
        // curvas de nivel: cada 10 m, y las maestras de 50 m más gruesas
        { const F=fuente(5), gr=Math.max(...F.g); for (const l of cerca(F,...B)) { const me=[], ma=[]; for (const c2 of l) if (F.g[c2.g]===gr) { if (m<48 || cien(c2)) ma.push(c2); } else if (m<11.5) me.push(c2); if (me.length) { x.strokeStyle='#a9622c'; x.globalAlpha=m<3.5?.80:m<6?.62:.44; x.lineWidth=(m<6?.72:.55)*px; traza(x,me,st); } if (ma.length) { x.strokeStyle='#84431a'; x.globalAlpha=m<17?.92:.74; x.lineWidth=(m<17?1.3:.85)*px; traza(x,ma,st); } yield; } x.globalAlpha=1; }
        // lagunas, ríos por orden
        x.fillStyle='#a9d8ec'; x.strokeStyle='#2a86b8'; x.lineWidth=.9*px; for (const a2 of atlas.real?.lagunas||[]) { const l=a2.p; let v=false; for (let i=0;i<l.length;i+=2) if (l[i]>B[0]&&l[i]<B[2]&&l[i+1]>B[1]&&l[i+1]<B[3]) { v=true; break; } if (!v && !(l[0]<X1&&l[0]>X0)) continue; x.beginPath(); for (let i=0;i<l.length;i+=2) i?x.lineTo(l[i],l[i+1]):x.moveTo(l[i],l[i+1]); x.closePath(); x.fill(); x.stroke(); }
        { const F=fuente(1); for (const l of cerca(F,...B)) { F.g.forEach((an,gi)=>{ if (m>13 && an<.3 || m>40 && an<.6) return; const de=l.filter(c2=>c2.g===gi); if (!de.length) return; x.strokeStyle='#1c86c8'; x.lineWidth=Math.max(.8,an*1.9+.45)*(m>13?.72:1)*px; traza(x,de,st); }); yield; } }
        // casas y vías
        if (m<=4.1 && conCasas && REAL.opciones?.edificios) { x.fillStyle='#6b544a'; x.beginPath(); const ya=new Set(); for (let j=Math.floor(B[1]/CEL);j<=Math.floor(B[3]/CEL);j++) for (let i=Math.floor(B[0]/CEL);i<=Math.floor(B[2]/CEL);i++) for (const h of casas.get(clave(i,j))||[]) if (!ya.has(h)) { ya.add(h); h.p.forEach(([a2,b2],i2)=>i2?x.lineTo(a2,b2):x.moveTo(a2,b2)); x.closePath(); } x.fill(); yield; }
        const T0=tramos(); if (!cajas) cajas=T0.map(({q:l})=>{ let a2=1e9,b2=1e9,c2=-1e9,d2=-1e9; for (let i=0;i<l.length;i+=2) { a2=Math.min(a2,l[i]); c2=Math.max(c2,l[i]); b2=Math.min(b2,l[i+1]); d2=Math.max(d2,l[i+1]); } return [a2,b2,c2,d2]; }); const vis=[]; T0.forEach((v,i)=>{ const b=cajas[i]; if (b[2]<B[0]||b[0]>B[2]||b[3]<B[1]||b[1]>B[3]) return; if (m>13 && v.t>2 && v.t!==6 || m>40 && v.t>1) return; vis.push(v); }); vis.sort((a2,b2)=>(b2.t===8?3:b2.t)-(a2.t===8?3:a2.t)); const esc=m>40?.5:m>13?.62:m>5.7?.78:1;
        for (const paso of [0,1]) for (const v of vis) { const [col,an,borde,raya]=VIAS[v.t]||VIAS[4], lw=Math.max(an*esc*px,borde?v.a*.8:0); if (!paso && !borde) continue; const l=v.q; x.beginPath(); for (let i=0;i<l.length;i+=2) i?x.lineTo(l[i],l[i+1]):x.moveTo(l[i],l[i+1]); if (paso) { x.strokeStyle=col; x.lineWidth=lw; x.lineCap=raya?'butt':'round'; x.setLineDash(raya?raya.map(r=>r*px*esc):[]); } else { x.strokeStyle='#4a372b'; x.lineWidth=lw+1.5*px*Math.max(.7,esc); } x.stroke(); } x.setLineDash([]); t.f=9;
      }

      // ---- rótulos que no se pisan, elegidos una vez por nivel: cotas de las curvas maestras, lugares y calles
      const rot=new Map(); function rotulos(L) {
        let r=rot.get(L); if (r) return r; const m=mNiv(L), d=66*m, gr=new Map(), l=[], libre=(x,z,D)=>{ const i=Math.floor(x/d), j=Math.floor(z/d), n=Math.ceil(D/d); for (let b=j-n;b<=j+n;b++) for (let a=i-n;a<=i+n;a++) for (const o of gr.get(clave(a,b))||[]) if (Math.hypot(o.x-x,(o.z-z)*1.5)<(D+o.D)/2) return false; return true; }, mete=(o)=>{ const k=clave(Math.floor(o.x/d),Math.floor(o.z/d)); let c=gr.get(k); if (!c) gr.set(k,c=[]); c.push(o); return o; };
        for (const p of LUG) { const t=p.n.replace(/^Punto más alto · /,''), o={x:p.x,z:p.z,t,k:p.n!==t?'cima':'lugar',D:Math.max(70,t.length*6.2)*m,c:p.n!==t?dec(ground(p.x/1000,p.z/1000)*1000)+' m':''}; if (libre(o.x,o.z,o.D*.9)) mete(o); }
        if (m<3.4) { const T0=tramos(), ya=new Map(), cand=[]; for (const v of T0) { if (!v.n || v.q.length<4) continue; let mj=null; const q=v.q; for (let i=0;i+2<q.length;i+=2) { let j=i+2; const a0=Math.atan2(q[j+1]-q[i+1],q[j]-q[i]); while (j+2<q.length && Math.abs(giro((Math.atan2(q[j+3]-q[j+1],q[j+2]-q[j])-a0)/G))<9) j+=2; const La=Math.hypot(q[j]-q[i],q[j+1]-q[i+1]); if (!mj || La>mj.L) mj={L:La,x:(q[i]+q[j])/2,z:(q[i+1]+q[j+1])/2,a:Math.atan2(q[j+1]-q[i+1],q[j]-q[i])}; } if (mj && mj.L>v.n.length*5.4*m*.62) cand.push({x:mj.x,z:mj.z,t:v.n,a:mj.a,k:'calle',D:Math.max(70,v.n.length*6)*m,o:(v.t===8?3:v.t)*1e5-mj.L}); } cand.sort((a,b)=>a.o-b.o); for (const o of cand) { const y=ya.get(o.t); if (y && y.some(p=>Math.hypot(p.x-o.x,p.z-o.z)<260*m)) continue; if (libre(o.x,o.z,o.D)) { mete(o); if (y) y.push(o); else ya.set(o.t,[o]); } } }
        const E=atlas.layers[5].labels, esc=m<1.5?'3500':m<3?'8000':m<6?'16000':'32000', filas=E[esc]||E['32000']||[], mult=m>48?100:50; for (const f of filas) { if (Number(f[2])%mult) continue; const o={x:f[0]-midX,z:midY-f[1],t:f[2],a:-(f[10]||0),k:'cota',D:62*m}; if (libre(o.x,o.z,o.D)) mete(o); }
        r={d,gr}; rot.set(L,r); return r; }

      // ---- cada llamada: teselas ya listas, un poco de trabajo pendiente y las capas vivas
      const elige=R=>{ const need=2*R/ (dMapa/kP); if (L0===null || need/mNiv(L0)>1.52 || need/mNiv(L0)<.96) L0=lim(Math.floor(2*Math.log2(need/.5)+.001),0,24); return L0; }; let dMapa=200, kP=1;
      const PASOS=[10,20,50,100,200,500,1000,2000,5000,10000,20000];
      function fondo(X,Z,R,n,k,ms) {
        dMapa=n; kP=k; const L=elige(R), m=mNiv(L), s=N*m, e=n/2/R, ver=(conCasas && REAL.opciones?.edificios ? 'c' : '')+k; reloj++; const falta=[]; let todas=true; const usa=[];
        const Q=R*1.32; for (let j=Math.floor((Z-Q)/s);j<=Math.floor((Z+Q)/s);j++) for (let i=Math.floor((X-Q)/s);i<=Math.floor((X+Q)/s);i++) { const cx=(i+.5)*s, cz=(j+.5)*s, fx=Math.max(0,Math.abs(cx-X)-s/2), fz=Math.max(0,Math.abs(cz-Z)-s/2), f2=fx*fx+fz*fz, fuera=f2>R*R*1.02; if (f2>Q*Q) continue; const id=L+'/'+i+'/'+j+'/'+ver; let t=teselas.get(id); if (!t) { t={id,L,i,j,s,k,f:0,cv:lona(N*k+2*PAD)}; t.gen=pinta(t,k); teselas.set(id,t); } t.uso=reloj; if (t.f<9) falta.push([Math.hypot(cx-X,cz-Z)+(fuera?1e7:t.f<1?0:1e6),t]); if (fuera) continue; if (t.f<1) todas=false; usa.push(t); }
        const pon=t=>{ if (t.f<1) return; const p=t.s*e/(N*t.k), q=PAD*p; mx.drawImage(t.cv,n/2+(t.i*t.s-X)*e-q,n/2+(t.j*t.s-Z)*e-q,t.cv.width*p,t.cv.width*p); }; mx.imageSmoothingEnabled=true; mx.imageSmoothingQuality='medium';
        if (!todas) { const otras=[...teselas.values()].filter(t=>t.L!==L && t.f>=1 && Math.abs(t.L-L)<9 && (t.i+1)*t.s>X-R && t.i*t.s<X+R && (t.j+1)*t.s>Z-R && t.j*t.s<Z+R).sort((a,b)=>Math.abs(b.L-L)-Math.abs(a.L-L)); for (const t of otras) { t.uso=reloj; pon(t); } } usa.forEach(pon);
        falta.sort((a,b)=>a[0]-b[0]); const t0=performance.now(); for (const [,t] of falta) { while (!t.gen.next().done) if (performance.now()-t0>ms) break; if (performance.now()-t0>ms) break; }
        const tope=k>1?48:72; if (teselas.size>tope) { const v=[...teselas.values()].sort((a,b)=>a.uso-b.uso); for (const t of v.slice(0,teselas.size-tope)) if (t.uso<reloj) { t.cv.width=t.cv.height=1; teselas.delete(t.id); } } return {L,m,falta:falta.filter(f=>f[0]<1e7).length};
      }
      return {tierra:(x,z)=>Math.abs(x)<=W5 && Math.abs(z)<=D5 && bil(costa(),x,z)>127,prepara:costa,fondo,rotulos,mNiv,PASOS,teselas,get curvas(){ const m=L0===null?1:mNiv(L0); return m<11.5?10:m<48?50:100; }};
    })();
    const CLASE_MAPA='grande', zoomMini=f=>{ mZ=lim(mZ*f,.2,8); guarda1('minimapa',mZ.toFixed(3)); }, amplia=v=>{ const c=cajaMini.classList, si=v??!c.contains(CLASE_MAPA); c.toggle(CLASE_MAPA,si); document.body.classList.toggle('v-carta',si); $('vMiniAmp').setAttribute('aria-pressed',String(si)); $('vMiniAmp').title=si?'Reducir el mapa (T)':'Ampliar el mapa (T)'; tMini=0; };
    // figuras vistas desde arriba, con el norte arriba y el frente hacia −y (px)
    const ovalo=(x,y,a,b,c)=>{ mx.beginPath(); mx.ellipse(x,y,a,b,0,0,7); mx.fillStyle=c; mx.fill(); mx.stroke(); }, caja=(x,y,w,h,r,c,b=true)=>{ mx.beginPath(); mx.moveTo(x+r,y); mx.arcTo(x+w,y,x+w,y+h,r); mx.arcTo(x+w,y+h,x,y+h,r); mx.arcTo(x,y+h,x,y,r); mx.arcTo(x,y,x+w,y,r); mx.closePath(); mx.fillStyle=c; mx.fill(); if (b) mx.stroke(); };
    const DESDE={ pie(){ caja(-4.6,1.2,9.2,6.4,2,'#e2602f'); ovalo(0,.4,8.4,3.9,'#23958b'); ovalo(0,-.6,5.3,5.3,'#f1d48f'); mx.beginPath(); mx.arc(0,-.6,2.7,0,7); mx.fillStyle='#d9b562'; mx.fill(); },
      bici(){ caja(-1.5,-13,3,8.5,1.5,'#26363b'); caja(-1.5,4.5,3,8.5,1.5,'#26363b'); mx.beginPath(); mx.moveTo(-6,-6.4); mx.lineTo(6,-6.4); mx.lineWidth=2.4; mx.stroke(); mx.lineWidth=1.2; ovalo(0,1.6,6.6,3.6,'#23958b'); ovalo(0,-1.6,3.3,4,'#ffffff'); },
      auto(){ caja(-6,-12.5,12,25,3,'#ffffff'); caja(-4.8,-5.8,9.6,4.6,1.3,'#22373e',false); caja(-4.6,3.4,9.2,7.6,1,'#a8b3b5',false); caja(-4.3,1.2,8.6,1.4,.5,'#22373e',false); },
      dron(){ for (const [x,y] of [[-6.6,-6.6],[6.6,-6.6],[-6.6,6.6],[6.6,6.6]]) { mx.beginPath(); mx.moveTo(0,0); mx.lineTo(x,y); mx.lineWidth=2.6; mx.stroke(); mx.lineWidth=1.2; ovalo(x,y,4.3,4.3,'#ffffffd8'); } mx.beginPath(); mx.moveTo(0,-7.4); mx.lineTo(4,4); mx.lineTo(0,2.2); mx.lineTo(-4,4); mx.closePath(); mx.fillStyle='#e4572e'; mx.fill(); mx.stroke(); } };
    let tRotulos=0; function mini() {
      const w=mc.clientWidth; if (!w) return; const k=Math.min(2,devicePixelRatio||1), nT=Math.round(w*k); if (mc.width!==nT) mc.width=mc.height=nT; const gran=cajaMini.classList.contains(CLASE_MAPA), aro=(gran?17:w<150?9:13)*k, n=nT-2*aro, h=(C.y-sue(C.x,C.z))*1000;
      const q=lim((modo==='calle' ? {pie:380,bici:480,auto:650}[S.paso] : lim(h*6,380,30000))*mZ*(gran?1.7:1),90,Math.max(width,depth)*560); mR=Math.abs(q/mR-1)<.004 ? q : mR*Math.pow(q/mR,.22); const X=C.x*1000, Z=C.z*1000, e=n/2/mR, R=mR, cx=nT/2;
      mx.setTransform(1,0,0,1,0,0); mx.clearRect(0,0,nT,nT); mx.save(); mx.beginPath(); mx.arc(cx,cx,n/2+1,0,7); mx.clip(); mx.fillStyle='#b5d8e6'; mx.fillRect(0,0,nT,nT); mx.translate(aro,aro); const b=CARTA.fondo(X,Z,R,n,k,viaje?3:compactWeather.matches?5:7), P=k/e; // P: metros por píxel de pantalla
      // cuadrícula UTM
      const paso=CARTA.PASOS.find(v=>v/P>=(gran?74:58))||50000, gx0=Math.ceil((midX+X-R)/paso)*paso, gz0=Math.ceil((midY-Z-R)/paso)*paso; mx.lineWidth=k; mx.strokeStyle='#17485e38'; mx.beginPath(); for (let E=gx0;E<=midX+X+R;E+=paso) { const x=n/2+(E-midX-X)*e; mx.moveTo(x,0); mx.lineTo(x,n); } for (let Y=gz0;Y<=midY-Z+R;Y+=paso) { const y=n/2+(midY-Y-Z)*e; mx.moveTo(0,y); mx.lineTo(n,y); } mx.stroke();
      // capas vivas: cuenca activa, cauce principal y sus cruces, ruta del dron
      mx.save(); mx.setTransform(e,0,0,e,aro+n/2-X*e,aro+n/2-Z*e); mx.lineJoin=mx.lineCap='round'; if (route) { if (route.rings) { mx.beginPath(); for (const r of route.rings) { let l=0; r.forEach(([a,c],i)=>{ if (i && i<r.length-1 && Math.hypot(a-r[l][0],c-r[l][1])<P*1.6) return; l=i; i?mx.lineTo(a,c):mx.moveTo(a,c); }); mx.closePath(); } mx.strokeStyle='#ffffffb0'; mx.lineWidth=3.4*P; mx.stroke(); mx.strokeStyle='#8a3fa8'; mx.lineWidth=1.5*P; mx.setLineDash([6*P,2.6*P,1.4*P,2.6*P]); mx.stroke(); mx.setLineDash([]); }
        mx.beginPath(); route.path.forEach((p,i)=>i?mx.lineTo(p[0],p[1]):mx.moveTo(p[0],p[1])); mx.strokeStyle='#0b6fbd'; mx.lineWidth=2.6*P; mx.stroke(); if (P<16) route.cruces.forEach((c,i)=>{ if (Math.hypot(c.x-X,c.z-Z)>R) return; mx.beginPath(); mx.arc(c.x,c.z,3.9*P,0,7); mx.fillStyle=COLOR_ESTADO[estadoCruces[i]?.k??0]; mx.strokeStyle='#0b2a34'; mx.lineWidth=1.3*P; mx.fill(); mx.stroke(); }); }
      if (modo==='dron' && D.rastro.length>1) { mx.beginPath(); D.rastro.forEach((p,i)=>i?mx.lineTo(p[0]*1000,p[1]*1000):mx.moveTo(p[0]*1000,p[1]*1000)); mx.strokeStyle='#d5401f'; mx.lineWidth=1.8*P; mx.setLineDash([5*P,4*P]); mx.stroke(); mx.setLineDash([]); } const meta=modo==='dron' ? D.auto?.x!==undefined && D.auto : S.meta; if (meta) { mx.beginPath(); mx.arc(meta.x*(modo==='dron'?1000:1),meta.z*(modo==='dron'?1000:1),meta.tipo==='orbita'?meta.r:5*P,0,7); mx.strokeStyle='#fff'; mx.lineWidth=4*P; mx.stroke(); mx.strokeStyle='#d5401f'; mx.lineWidth=2*P; mx.stroke(); } mx.restore();
      // cono de visión
      mx.save(); mx.translate(n/2,n/2); mx.scale(k,k); { const a=Math.min(1.15,C.fov*G*.5*Math.min(1.6,camera.aspect)), r=gran?92:58, g=mx.createRadialGradient(0,0,4,0,0,r); g.addColorStop(0,'#1457b0a8'); g.addColorStop(.62,'#1457b05c'); g.addColorStop(1,'#1457b000'); mx.rotate(C.yaw*G); mx.beginPath(); mx.moveTo(0,0); mx.arc(0,0,r,-Math.PI/2-a,-Math.PI/2+a); mx.closePath(); mx.fillStyle=g; mx.fill(); } mx.restore();
      // cotas y nombres
      { const {d,gr}=CARTA.rotulos(b.L), lim2=Math.pow(n/2/k-(gran?16:12),2), f=(p,t)=>(p?p+' ':'')+t+'px '+CSS_FONT; mx.save(); mx.textAlign='center'; mx.textBaseline='middle'; mx.lineJoin='round'; for (let j=Math.floor((Z-R)/d);j<=Math.floor((Z+R)/d);j++) for (let i=Math.floor((X-R)/d);i<=Math.floor((X+R)/d);i++) for (const o of gr.get(clave(i,j))||[]) { const x=(o.x-X)/P, y=(o.z-Z)/P, r2=x*x+y*y; if (r2>lim2) continue; mx.setTransform(k,0,0,k,aro+n/2+x*k,aro+n/2+y*k); if (o.k==='cota'||o.k==='calle') { if (r2<200) continue; let a=o.a; a=Math.atan2(Math.sin(a),Math.cos(a)); if (a>Math.PI/2) a-=Math.PI; if (a<=-Math.PI/2) a+=Math.PI; mx.rotate(a); if (o.k==='cota') { mx.font=f('600',9.5); mx.lineWidth=2.6; mx.strokeStyle='#fbf6e6e0'; mx.strokeText(o.t,0,0); mx.fillStyle='#6d3512'; } else { mx.font=f('500',9); mx.lineWidth=2.8; mx.strokeStyle='#ffffffe6'; mx.strokeText(o.t,0,0); mx.fillStyle='#2d2a28'; } mx.fillText(o.t,0,0); continue; }
          mx.lineWidth=1.1; mx.strokeStyle='#fff'; mx.fillStyle='#1d2a2e'; mx.beginPath(); if (o.k==='cima') { mx.moveTo(0,-4.6); mx.lineTo(4.4,3.2); mx.lineTo(-4.4,3.2); mx.closePath(); } else mx.arc(0,0,3,0,7); mx.fill(); mx.stroke(); mx.font=f('700',gran?11.5:w<150?8.8:10.5); const tw=mx.measureText(o.t).width/2, choca=s=>Math.abs(x)<tw+13 && Math.abs(y+s*11.5)<19; let ab=y<n/k/2-26 ? 1 : -1; if (choca(ab) && !choca(-ab)) ab=-ab; else if (choca(ab)) { ab=y>=-6?1:-1; mx.translate(0,ab*22-(y+ab*11.5)); } { const ly=y+ab*11.5, me=Math.sqrt(Math.max(0,Math.pow(n/2/k-5,2)-ly*ly))-tw; if (me>0) mx.translate(lim(x,-me,me)-x,0); } mx.lineWidth=3; mx.strokeStyle='#ffffffe8'; mx.strokeText(o.t,0,ab*11.5); mx.fillStyle='#16262b'; mx.fillText(o.t,0,ab*11.5); if (o.c) { mx.font=f('500',9); mx.strokeText(o.c,0,ab*22); mx.fillText(o.c,0,ab*22); } } mx.restore(); }
      // quien se mueve
      mx.save(); mx.translate(n/2,n/2); { const s=k*(gran?1.12:w<150?.72:.92); mx.scale(s,s); mx.rotate((modo==='dron'||!S.tercera?C.yaw:S.rum)*G); mx.lineJoin='round'; mx.shadowColor='#00101866'; mx.shadowBlur=5*k; mx.shadowOffsetY=1.5*k; mx.strokeStyle='#0c2229'; mx.lineWidth=1.2; const que=modo==='dron'?'dron':S.paso; mx.beginPath(); mx.arc(0,0,que==='pie'?9.5:14,0,7); mx.fillStyle='#ffffff8c'; mx.fill(); mx.shadowColor='transparent'; DESDE[que](); } mx.restore(); mx.restore();
      // aro con los puntos cardinales
      mx.setTransform(k,0,0,k,cx,cx); const r0=n/2/k, r1=w/2-.8, rm=(r0+r1)/2; mx.beginPath(); mx.arc(0,0,r1,0,2*Math.PI); mx.closePath(); mx.moveTo(r0,0); mx.arc(0,0,r0,0,2*Math.PI); mx.closePath(); mx.fillStyle='#0a262fe8'; mx.fill('evenodd'); mx.lineWidth=1.4; mx.strokeStyle='#f4fbfa'; mx.beginPath(); mx.arc(0,0,r0,0,7); mx.stroke(); mx.lineWidth=.8; mx.strokeStyle='#a9d4d680'; mx.beginPath(); mx.arc(0,0,r1,0,7); mx.stroke();
      if (w>=150) { mx.strokeStyle='#b9d6da'; mx.beginPath(); for (let a=0;a<360;a+=10) { if (a%90===0) continue; const s=Math.sin(a*G), c=-Math.cos(a*G), l=a%30?1.6:3.2; mx.moveTo(s*(rm-l),c*(rm-l)); mx.lineTo(s*(rm+l),c*(rm+l)); } mx.lineWidth=.9; mx.stroke(); } mx.textAlign='center'; mx.textBaseline='middle'; mx.font='700 '+(gran?12:w<150?8:10)+'px '+CSS_FONT; ['N','E','S','O'].forEach((t,i)=>{ const a=i*90*G; mx.fillStyle=i?'#e2f0f1':'#ffb38f'; mx.fillText(t,Math.sin(a)*rm,-Math.cos(a)*rm+.5); }); mx.save(); mx.rotate(C.yaw*G); { const u=Math.min(6,(r1-r0)*.46); mx.beginPath(); mx.moveTo(0,-rm-u); mx.lineTo(u,-rm+u*.85); mx.lineTo(0,-rm+u*.35); mx.lineTo(-u,-rm+u*.85); mx.closePath(); mx.fillStyle='#ffd88d'; mx.strokeStyle='#0a262f'; mx.lineWidth=1.6; mx.stroke(); mx.fill(); } mx.restore();
      if (gran) { mx.font='600 9.5px '+CSS_FONT; mx.fillStyle='#17485e'; mx.strokeStyle='#ffffffd8'; mx.lineWidth=2.6; const E1=v=>{ const s=String(Math.round(v)); return paso>=1000 ? UT.format(v/1000)+' km' : UT.format(v); }; for (let E=gx0;E<=midX+X+R;E+=paso) { const x=(E-midX-X)/P, y=Math.sqrt(Math.max(0,(r0-13)*(r0-13)-x*x)); if (Math.abs(x)>r0*.62) continue; mx.strokeText(E1(E),x,y); mx.fillText(E1(E),x,y); } for (let Y=gz0;Y<=midY-Z+R;Y+=paso) { const y=(midY-Y-Z)/P, x=-Math.sqrt(Math.max(0,(r0-30)*(r0-30)-y*y)); if (Math.abs(y)>r0*.62) continue; mx.strokeText(E1(Y),x,y); mx.fillText(E1(Y),x,y); } }
      // escala gráfica
      const tope=(gran?130:78)*P, d10=Math.pow(10,Math.floor(Math.log10(tope))), reg=[5,2,1].map(v=>v*d10).find(v=>v<=tope)||d10; const an=(reg/P).toFixed(1)+'px', bar=$('vMiniReg'); if (bar.style.width!==an) bar.style.width=an; pone('vMiniEsc',metros(reg)); pone('vMiniCur','Curvas cada '+CARTA.curvas+' m'); const no=REAL.activo && (H=>H<5.9||H>18.45)(REAL.hora??12) ? 'brightness(.80)' : ''; if (mc.style.filter!==no) mc.style.filter=no;
    }
    mc.addEventListener('click',e=>{ if (viaje) return; const r=mc.getBoundingClientRect(), g=(cajaMini.classList.contains(CLASE_MAPA)?17:r.width<150?9:13), dx=(e.clientX-r.left-r.width/2)/(r.width/2-g), dz=(e.clientY-r.top-r.height/2)/(r.height/2-g); if (dx*dx+dz*dz>1) return; const x=C.x+dx*mR/1000, z=C.z+dz*mR/1000; if (modo==='dron') { D.auto={tipo:'punto',x,z}; marcas(); } else { if (ground(x,z)<=0 && !via(x*1000,z*1000,30)) { avisa('Eso es mar. Elige un punto en tierra.',1800); return; } calle(x,z,C.yaw); } });
    mc.addEventListener('wheel',e=>{ e.preventDefault(); zoomMini(Math.exp(lim(e.deltaY,-120,120)*.0022)); },{passive:false}); $('vMiniMas').addEventListener('click',e=>{ zoomMini(1/1.5); e.currentTarget.blur(); }); $('vMiniMenos').addEventListener('click',e=>{ zoomMini(1.5); e.currentTarget.blur(); }); $('vMiniAmp').addEventListener('click',e=>{ amplia(); e.currentTarget.blur(); });

    // ---- botones y listas
    const TECLA=t=>'<kbd>'+t+'</kbd>', AYUDA=()=>modo==='dron' ? D.facil
      ? TECLA('W S')+' o '+TECLA('↑ ↓')+' avanza y retrocede<br>'+TECLA('A D')+' o '+TECLA('← →')+' gira<br>'+TECLA('E Q')+' o la rueda: sube y baja<br>'+TECLA('Mayús')+' acelera, '+TECLA('1')+' a '+TECLA('4')+' cambian la velocidad<br>Toca el suelo y el dron vuela hasta ahí.'
      : TECLA('W A S D')+' mueven, '+TECLA('← →')+' giran<br>'+TECLA('↑ ↓')+' cambian la altura<br>'+TECLA('Mayús')+' acelera, '+TECLA('1')+' a '+TECLA('4')+' cambian la velocidad<br>'+TECLA('K')+' vuelve a los mandos fáciles.'
      : (S.paso==='pie' ? TECLA('W A S D')+' caminas, '+TECLA('Mayús')+' corres<br>Arrastra para mirar alrededor' : TECLA('W S')+' o '+TECLA('↑ ↓')+' avanza y retrocede<br>'+TECLA('A D')+' o '+TECLA('← →')+' gira, '+TECLA('Mayús')+' acelera')+(S.paso==='pie' ? '<br>Toca una flecha, el suelo o un techo para ir ahí<br>'+TECLA('Espacio')+' salta o trepa lo que tengas delante<br>' : '<br>Toca una flecha o el suelo para ir ahí<br>')+TECLA('R')+' recorre la vía, '+TECLA('C')+' cambia la vista'; let usos=0;
    function ayuda() { usos=0; $('vAyuda').innerHTML=modo==='dron'||modo==='calle' ? AYUDA() : ''; $('vAyuda').classList.remove('no'); } function ayudaFuera() { if (++usos===9) $('vAyuda').classList.add('no'); }
    const ICO={baja:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="4.6" r="2.1"/><path d="M12 7.6v6.2M12 13.8 9.2 21M12 13.8l3 7.2M8 10.4l4-2 4.2 2.6"/></svg><span>Bajar</span>',sube:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.2" cy="6" r="2.9"/><circle cx="18.8" cy="6" r="2.9"/><circle cx="5.2" cy="18" r="2.9"/><circle cx="18.8" cy="18" r="2.9"/><path d="m7.3 8.1 3 2.6m3.4 0 3-2.6M7.3 15.9l3-2.6m3.4 0 3 2.6"/><rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1.3"/></svg><span>Despegar</span>'};
    function marcas() { for (const b of document.querySelectorAll('[data-auto]')) b.setAttribute('aria-pressed',String(D.auto?.tipo===b.dataset.auto)); $('vTercera').setAttribute('aria-pressed',String(D.tercera)); $('vExperto').setAttribute('aria-pressed',String(!D.facil)); $('vOjos').setAttribute('aria-pressed',String(!S.tercera)); document.querySelectorAll('[data-marcha]').forEach((b,i)=>b.setAttribute('aria-pressed',String(D.vel===MARCHAS[i]))); $('vRecorre').setAttribute('aria-pressed',String(S.recorre)); for (const b of document.querySelectorAll('[data-paso]')) b.setAttribute('aria-pressed',String(S.paso===b.dataset.paso)); const c=$('vCambia'); c.innerHTML=ICO[modo==='calle'?'sube':'baja']; c.title=modo==='calle'?'Despegar el dron desde aquí':'Bajar a pie aquí debajo'; }
    for (const b of document.querySelectorAll('[data-auto]')) b.addEventListener('click',()=>{ piloto(b.dataset.auto); b.blur(); }); for (const b of document.querySelectorAll('[data-paso]')) b.addEventListener('click',()=>{ cambiaPaso(b.dataset.paso); b.blur(); }); for (const b of document.querySelectorAll('[data-marcha]')) b.addEventListener('click',()=>{ marcha(Number(b.dataset.marcha)); b.blur(); }); $('vExperto').addEventListener('click',e=>{ experto(); e.currentTarget.blur(); }); $('vOjos').addEventListener('click',e=>{ ojos(); e.currentTarget.blur(); }); $('vTercera').addEventListener('click',e=>{ tercera(); e.currentTarget.blur(); }); $('vRecorre').addEventListener('click',e=>{ recorre(); e.currentTarget.blur(); }); $('vTrepa').addEventListener('pointerdown',e=>{ e.preventDefault(); salta(); }); $('vTrepa').addEventListener('keydown',e=>{ if (e.code==='Enter') { e.preventDefault(); salta(); } });
    $('vCambia').addEventListener('click',e=>{ e.currentTarget.blur(); if (viaje) return; if (modo==='dron') { const q=SOL.suelo(C.x*1000,C.z*1000,C.y*1000,.02,-1e6); if (q.s && !q.s.fino) { calle(C.x,C.z,C.yaw,false,30,true); return; } if (ground(C.x,C.z)<=0 && !via(C.x*1000,C.z*1000,320)) { avisa('Debajo hay mar. Vuela sobre tierra para bajar.'); return; } calle(C.x,C.z,C.yaw,false,ground(C.x,C.z)<=0?320:30); } else dron(C.x,C.z,32,C.yaw,-16); });
    $('vSonido').addEventListener('click',e=>{ sonido(); e.currentTarget.blur(); }); sonido(SONIDO.estado); $('vSalir').addEventListener('click',()=>sale()); $('vFoto').addEventListener('click',e=>{ foto(); e.currentTarget.blur(); }); $('vGrabar').addEventListener('click',e=>{ graba(); e.currentTarget.blur(); }); $('vDatos').addEventListener('click',e=>{ ponDatos(!V.datos); e.currentTarget.blur(); }); $('vLuz').addEventListener('click',e=>{ luz(); e.currentTarget.blur(); });
    const LUCES=[[6.25,'Amanecer'],[8.5,'Mañana'],[12.25,'Mediodía'],[16.5,'Tarde'],[18,'Atardecer'],[20.5,'Noche']]; function luz() { const o=REAL.opciones; if (!REAL.activo) { avisa('La hora del sol solo cambia en el entorno realista. Actívalo en Entorno.'); return; } const h=o.horaDatos?REAL.hora:o.hora, i=LUCES.findIndex(([v])=>v>h+.02), [v,t]=LUCES[i<0?0:i]; o.horaDatos=false; o.hora=v; $('rHora').value=v; $('rHora').dispatchEvent(new Event('input')); $('rHoraDatos').checked=false; $('rHora').disabled=false; pone('vLuzT',t); }
    $('vAguaVer').addEventListener('click',()=>{ const b=$('vAguaVer'), v=b.getAttribute('aria-expanded')!=='true'; b.setAttribute('aria-expanded',String(v)); b.blur(); }); if (compactWeather.matches) $('vAguaVer').setAttribute('aria-expanded','false');
    const paso=n=>{ selectWeatherHour(weatherIndex+n); tHud=0; }; let corre=0; const para=()=>{ clearInterval(corre); corre=0; $('vCorre').setAttribute('aria-pressed','false'); $('vCorre').textContent='▶'; };
    $('vAtras').addEventListener('click',e=>{ para(); paso(-1); e.currentTarget.blur(); }); $('vSigue').addEventListener('click',e=>{ para(); paso(1); e.currentTarget.blur(); }); $('vCorre').addEventListener('click',e=>{ e.currentTarget.blur(); if (corre) { para(); return; } if (weatherIndex>=weatherSeries.length-1) selectWeatherHour(0); $('vCorre').setAttribute('aria-pressed','true'); $('vCorre').textContent='❚❚'; corre=setInterval(()=>{ if (modo==='mapa' || weatherIndex>=weatherSeries.length-1) { para(); return; } paso(1); },900); });
    $('vEscenario').addEventListener('change',()=>{ para(); $('gEscenario').value=$('vEscenario').value; $('gEscenario').dispatchEvent(new Event('change')); $('vEscenario').blur(); });
    $('vCruce').addEventListener('click',()=>{ const c=route?.cruces[$('vCruce').dataset.i]; if (!c || viaje) return; irA(c.x/1000,c.z/1000,34,C.yaw); $('vCruce').blur(); });
    let llenoDe=''; function llena() { const e=$('vEscenario'); if (!e.options.length) e.innerHTML=$('gEscenario').innerHTML; e.value=$('gEscenario').value; const s=$('vIr'), k=route?.basin?.name||''; if (llenoDe===k) return; llenoDe=k; s.innerHTML=''; const o=(t,v)=>{ const q=document.createElement('option'); q.textContent=t; q.value=v; return q; }, g=t=>{ const q=document.createElement('optgroup'); q.label=t; return q; }; s.append(o('Elige un lugar…','')); const a=g('Lugares de '+cfg.nombre); LUG.forEach((l,i)=>a.append(o(l.n,'l'+i))); s.append(a); if (route) { const b=g(k); b.append(o('Cabecera del cauce principal','c0'),o('Desembocadura','c1')); route.cruces.slice(0,60).forEach((c,i)=>b.append(o('Cruce '+c.id,'x'+i))); s.append(b); } }
    function irA(x,z,h,yaw) { if (modo==='dron') { D.auto=null; D.h=h; marcas(); viaja({x,z,y:sue(x,z)+h/1000,yaw,pit:-16,fov:58},{arcoSiempre:true,fin(){ D.rastro=[]; activaCuenca(); }}); } else calle(x,z,yaw,false,170); }
    $('vIr').addEventListener('change',()=>{ const v=$('vIr').value; $('vIr').value=''; $('vIr').blur(); if (!v || viaje) return; const i=Number(v.slice(1)); if (v[0]==='l') { const l=LUG[i], r=l.r*G, d=modo==='dron' ? l.h*1.5 : 0; irA((l.x-Math.sin(r)*d)/1000,(l.z+Math.cos(r)*d)/1000,l.h,l.r); } else if (v[0]==='c') { const p=route.path, P=enRuta(p,i?p[p.length-1][2]-60:4); irA(P[0]/1000,P[1]/1000,36,Math.atan2(P[2],-P[3])/G); } else { const c=route.cruces[i]; irA(c.x/1000,c.z/1000,30,C.yaw); } });
    $('gEscenario').addEventListener('change',()=>{ $('vEscenario').value=$('gEscenario').value; }); $('basinSelect').addEventListener('change',()=>setTimeout(()=>{ if (modo==='dron'||modo==='calle') llena(); },60));

    // ---- foto y video, siempre con el crédito dentro de la imagen
    const CREDITO=$('credito').textContent.trim().replace(/\s*·\s*/g,'  ·  '), FUENTES='Datos: DTM y capas del proyecto · Copernicus Sentinel-2 · ESA WorldCover · © OpenStreetMap'; let quiereFoto=false, rec=null;
    function pie(c,w,h) { // franja discreta: a la izquierda el lugar, a la derecha el crédito y las fuentes
      const k=Math.max(.62,Math.min(w,h*1.6)/1280), g=c.createLinearGradient(0,h-64*k,0,h); g.addColorStop(0,'#04161d00'); g.addColorStop(1,'#04161d8c'); c.fillStyle=g; c.fillRect(0,h-64*k,w,64*k); const t=(s,x,y,f,al,col)=>{ c.font=f+' '+CSS_FONT; c.textAlign=al; c.fillStyle=col; c.fillText(s,x,y); }, a=18*k; c.shadowColor='#00121cb0'; c.shadowBlur=2.5*k;
      const l=lugarDe(C.x,C.z), izq=[$('vLugar').textContent,l && l.d<900 ? l.n.split(',')[0] : '',cfg.nombre].filter(Boolean).join(' · '); t(izq,a,h-26*k,'600 '+14*k+'px','left','#fffffff0'); t(coordenadas(C.x,C.z)+' · rumbo '+String(Math.round(((C.yaw%360)+360)%360)%360).padStart(3,'0')+'°'+(modo==='dron'?' · dron a '+dec((C.y-sue(C.x,C.z))*1000)+' m':''),a,h-11*k,'400 '+10.5*k+'px','left','#e2eef0c0');
      t(CREDITO,w-a,h-26*k,'500 '+11.5*k+'px','right','#ffffffd9'); t(FUENTES,w-a,h-11*k,'400 '+9*k+'px','right','#e2eef099'); c.shadowBlur=0; }
    const nombre=ext=>{ const f=new Date(), p=v=>String(v).padStart(2,'0'); return ((modo==='dron'?'Dron ':'Terreno ')+$('vLugar').textContent+' '+cfg.nombre+' '+f.getFullYear()+'-'+p(f.getMonth()+1)+'-'+p(f.getDate())+' '+p(f.getHours())+p(f.getMinutes())+p(f.getSeconds())).normalize('NFD').replace(/[^A-Za-z0-9 ._-]/g,'').replace(/\s+/g,' ')+'.'+ext; };
    function guarda(b,n) { const a=document.createElement('a'), u=URL.createObjectURL(b); a.href=u; a.download=n; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),30000); }
    function foto() { quiereFoto=true; }
    function graba() {
      if (rec) { const r=rec; rec=null; $('vGrabar').setAttribute('aria-pressed','false'); $('vGrabar').lastElementChild.textContent='Grabar'; try { r.r.stop(); } catch {} return; }
      const son=SONIDO.pista(), tipo=window.MediaRecorder && [...(son?['video/mp4;codecs=avc1.640028,mp4a.40.2','video/mp4;codecs=avc1.640028,opus','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus']:[]),'video/mp4;codecs=avc1.640028','video/mp4;codecs=avc1.42E01E','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t)); if (!tipo || !lienzo.captureStream) { avisa('Este navegador no permite grabar video. Prueba con Chrome o Edge.'); return; }
      const k=Math.min(1,1920/lienzo.width,1080/lienzo.height), c=document.createElement('canvas'); c.width=Math.round(lienzo.width*k/2)*2; c.height=Math.round(lienzo.height*k/2)*2; const x=c.getContext('2d'); x.drawImage(lienzo,0,0,c.width,c.height); const s=c.captureStream(30); if (son && /mp4a|opus|webm$/.test(tipo)) s.addTrack(son); const r=new MediaRecorder(s,{mimeType:tipo,videoBitsPerSecond:14e6}), p=[], n=nombre(tipo.includes('mp4')?'mp4':'webm'); r.ondataavailable=e=>{ if (e.data.size) p.push(e.data); }; r.onstop=()=>{ s.getTracks().forEach(t=>t.stop()); if (p.length) { guarda(new Blob(p,{type:tipo.split(';')[0]}),n); avisa('Video guardado con el crédito del mapa'); } }; r.start(1000); rec={r,c,x,t:performance.now()}; $('vGrabar').setAttribute('aria-pressed','true');
    }
    function despues(now) { // justo después de dibujar, mientras el lienzo conserva la imagen
      if (rec) { rec.x.drawImage(lienzo,0,0,rec.c.width,rec.c.height); pie(rec.x,rec.c.width,rec.c.height); const s=Math.floor((now-rec.t)/1000); pone2(s); if (s>=600) graba(); }
      if (quiereFoto) { quiereFoto=false; const c=document.createElement('canvas'); c.width=lienzo.width; c.height=lienzo.height; const x=c.getContext('2d'); x.drawImage(lienzo,0,0); pie(x,c.width,c.height); const n=nombre('png'); c.toBlob(b=>{ if (!b) return; guarda(b,n); avisa('Foto guardada con el crédito del mapa'); },'image/png'); }
    }
    let ultS=-1; const pone2=s=>{ if (s===ultS) return; ultS=s; $('vGrabar').lastElementChild.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0'); };
    marcas(); setTimeout(()=>{ if (document.hidden) return; const f=()=>{ CARTA.prepara(); if (SONIDO.estado!==2) SONIDO.prepara(); }; window.requestIdleCallback?requestIdleCallback(f,{timeout:6000}):f(); },7000);
    return {CARTA,tr:tramos,amplia,zoomMini,get mR(){ return mR; },ponFigura,piso,SOL,salta,alFrente,cima(x,z){ if (!SOL.lista) { if (!REAL.edis?.length) return -9; SOL.prepara(); } return SOL.cima(x*1000,z*1000,3)/1000; },mandos,experto,marcha,ojos,cambiaPaso,ejes,PASO,MARCHAS,cuadro,despues,get near(){ return near; },get modo(){ return modo; },get sinRotulos(){ return modo!=='mapa' && modo!=='elige' && !V.datos; },C,D,S,V,dron,calle,sale,viajando:()=>Boolean(viaje),saltar(){ if (viaje) viaje.t=1-1e-9; },via,casaEn,sigueVia,rayo,calado,piloto,recorre,toca,teclas,flechas,elegido,abreElige,irA,luz,get rec(){ return rec; },cuencaEn,get punto(){ return punto; },tablero,mini,brujula};
  })();

  // el aviso de carga se quita cuando ya hay un cuadro en pantalla: la primera vez el navegador compila los sombreadores
  let estrenado = false;

  const formatter = new Intl.NumberFormat('es-EC');
  let previousOverviewWeather;
  let previous = '', lastLabelFrame = -200, lastLegendFrame = -200;
  let dormida=false;
  function frame(now) {
    if (oculta()) { if (!dormida) REAL.duerme?.(); dormida=true; setTimeout(()=>requestAnimationFrame(frame),200); return; }
    if (dormida) { dormida=false; REAL.despierta?.(); alDia(); graphs.schedule(); }
    advanceRiver(now);
    if (transition) {
      const t = transition.duration ? Math.min(1, (now - transition.start) / transition.duration) : 1;
      const eased = t * t * (3 - 2 * t);
      controls.target.lerpVectors(transition.oldTarget, transition.target, eased);
      camera.position.lerpVectors(transition.from, transition.to, eased);
      if (t === 1) {
        transition = null;
        if (tour) goTo((viewIndex + 1) % views.length, 9500);
      }
    }
    const vuela = VUELO.cuadro(now), suelo = Math.max(0, ground(camera.position.x, camera.position.z)) * exaggeration;
    if (!vuela) {
      controls.target.x = (T.MathUtils || T.Math).clamp(controls.target.x, -width / 2, width / 2);
      controls.target.z = (T.MathUtils || T.Math).clamp(controls.target.z, -depth / 2, depth / 2);
      camera.position.y = Math.max(suelo + .018, camera.position.y - suelo < .13 ? VUELO.cima(camera.position.x, camera.position.z) + .007 : 0, camera.position.y);
      controls.update();
    }
    // La neblina y el plano cercano se ajustan a la distancia de la vista (Isabela mide 134 km de norte a sur).
    const reach = camera.position.distanceTo(controls.target);
    const near = vuela ? VUELO.near : REAL.activo ? Math.min(1.2, Math.max(.0045, Math.min(reach * .03, (camera.position.y - suelo) * .55))) : Math.min(1.2, Math.max(.025, reach * .008));
    if (Math.abs(near - camera.near) > camera.near * .06) { camera.near = near; camera.updateProjectionMatrix(); }
    scene.fog.density = .012 * Math.min(1, 62 / Math.max(1, reach));
    sea.material.uniforms.hazeRate.value = scene.fog.density ** 2;
    camera.updateMatrixWorld(true);
    const metersPerPixel = camera.position.distanceTo(controls.target) * 2000 *
      Math.tan((T.MathUtils || T.Math).degToRad(camera.fov / 2)) / innerHeight;
    const scale = metersPerPixel * 96 / .0254;
    updateContourZoom(scale);
    const visible = atlas.layers.map((layer, i) => layerVisible(layer, treeRows[i], scale));
    updateDetail(scale, visible);
    const state = visible.join(',') + '|' + (scale <= detailScale) + (scale <= detailScale && [...streams.values()].every(stream => stream.ready || !visible[stream.i]));
    const weatherMesh=contourMeshes[0];
    const overviewWeather=!sat.open && scale>detailScale ? weatherMesh : undefined;
    if (weatherMesh) weatherMesh.visible=!sat.open && scale<=detailScale;
    if (dirty || state !== previous || overviewWeather !== previousOverviewWeather) {
      compose(scale, visible, overviewWeather);
      previousOverviewWeather=overviewWeather;
      previous = state;
      dirty = false;
      atlas.layers.forEach((layer, i) => {
        treeRows[i].label.dataset.scale = String(Boolean((layer.min && scale > layer.min) || (layer.max && scale < layer.max)));
      });
    }
    if (now - lastLabelFrame > 65) {
      if (!VUELO.sinRotulos) refreshLabels(scale, visible);
      lastLabelFrame = now;
      const power = 10 ** Math.floor(Math.log10(metersPerPixel * 92));
      const barMeters = ([5, 2, 1].find(value => value * power <= metersPerPixel * 92) || 1) * power;
      $('scaleText').textContent = '\u2248 1:' + formatter.format(Math.round(scale / 100) * 100) + ' · ' +
        formatter.format(barMeters >= 1000 ? barMeters / 1000 : barMeters) + (barMeters >= 1000 ? ' km' : ' m');
      $('bar').style.width = barMeters / metersPerPixel + 'px';
      $('detailMode').hidden = scale > detailScale;
      $('needle').style.transform = 'rotate(' + controls.getAzimuthalAngle() + 'rad)';
    }
    sea.material.uniforms.clock.value = reducedMotion.matches ? 0 : now / 1000;
    if(sat.open){arrowField.visible=false;sat.layout()}
    else renderRiver(now, scale, visible[1]);
    satelite.cuadro(scale,false);
    panelFuentes.ubicar(sat.open,scale);
    measure.draw();
    graphs.move(now);
    if (!$('mapLegend').hidden && now - lastLegendFrame > 100) {
      updateMapLegend(scale, visible);
      lastLegendFrame = now;
    }
    alzaFlechas.value = REAL.activo ? .011 : 0;
    INFRA.cuadro(now); INUN?.cuadro();
    REAL.pinta(now, scale);
    VUELO.despues(now);
    if (!estrenado) { estrenado = true; $('status').hidden = true; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})().catch(error => {
  console.error(error);
  const status = document.getElementById('status');
  status.dataset.error = error.message;
  status.hidden = false;
  status.textContent = 'No se pudo iniciar la vista 3D. Comprueba que tu navegador tenga WebGL habilitado.';
});

