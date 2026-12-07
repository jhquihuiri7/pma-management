# Lee el árbol del proyecto QGIS y escribe jobs.json: una entrada por capa vectorial, en orden de arriba abajo.
import sys, json, re, unicodedata, xml.etree.ElementTree as ET
qgs, out = sys.argv[1], sys.argv[2]
r = ET.parse(qgs).getroot()
ml = {m.findtext('id'): m for m in r.iter('maplayer')}
def slug(s): return re.sub(r'[^a-z0-9]+', '_', unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()).strip('_')
jobs = []
def walk(node, path, checked):
    for ch in node:
        if ch.tag == 'layer-tree-group':
            walk(ch, path + [ch.get('name')], checked and ch.get('checked') == 'Qt::Checked')
        elif ch.tag == 'layer-tree-layer':
            m = ml[ch.get('id')]
            ds = m.findtext('datasource'); prov = m.findtext('provider')
            entry = {"id": ch.get('id'), "path": path, "qgisName": ch.get('name'), "type": m.get('type'), "provider": prov, "datasource": ds,
                     "visible": checked and ch.get('checked') == 'Qt::Checked', "crs": m.findtext('srs/spatialrefsys/authid')}
            if m.get('type') == 'vector' and prov == 'ogr':
                f, _, lay = ds.partition('|layername=')
                entry["file"] = f[2:] if f.startswith('./') else f
                entry["layer"] = lay or None
                entry["key"] = slug('_'.join(path[1:2] + [ch.get('name')]))
            jobs.append(entry)
walk(r.find('layer-tree-group'), [], True)
json.dump(jobs, open(out, 'w'), ensure_ascii=False, indent=1)
for j in jobs: print(j.get('key', '-'), '|', j['type'], j['provider'], '| vis', j['visible'], '|', j.get('file'), j.get('layer'))
