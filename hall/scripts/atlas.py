"""Build offline display layers from the xiedajian/china-geojson-offline archive.
Usage: python hall/scripts/atlas.py .local/china-offline.zip .local/tw-map.zip
Taiwan supplementary TopoJSON: waiting7777/taiwan-vue-components (MIT).
"""
from pathlib import Path
import json
import subprocess
import sys
import zipfile

hall = Path(__file__).resolve().parents[1]
out = hall / 'public/atlas'
out.mkdir(parents=True, exist_ok=True)
archive = zipfile.ZipFile(sys.argv[1])
files = {Path(p).stem: p for p in archive.namelist() if '/data/' in p and p.endswith('.json')}
areas = {}
supplement = zipfile.ZipFile(sys.argv[2])
root = 'taiwan-vue-components-master/'
(hall/'LICENSES/third-party/taiwan-vue-components-MIT.txt').write_bytes(supplement.read(root+'LICENSE'))


def topology(key):
    data = json.loads(supplement.read(root+'src/json/'+key+'.json'))
    sx, sy = data['transform']['scale']
    tx, ty = data['transform']['translate']
    arcs = []
    for arc in data['arcs']:
        x = y = 0
        points = []
        for dx, dy in arc:
            x += dx
            y += dy
            points.append([tx+x*sx,ty+y*sy])
        arcs.append(points)

    def ring(ids):
        points = []
        for idx in ids:
            arc = arcs[idx] if idx >= 0 else arcs[~idx][::-1]
            points.extend(arc[1:] if points else arc)
        if points[-1]!=points[0]:
            points.append(points[0])
        return points

    for g in data['objects']['map']['geometries']:
        p = g['properties']
        polys = g['arcs'] if g['type']=='MultiPolygon' else [g['arcs']]
        yield dict(properties=dict(adcode=p['id'],name=p['name']),
                   geometry=dict(type='MultiPolygon',coordinates=[[ring(r) for r in poly] for poly in polys]))


def features(code):
    return json.loads(archive.read(files[code]))['features']


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf8')


def simplify(points, tolerance):
    # Douglas-Peucker in display degrees, applied only to local render copies.
    keep = {0, len(points)-1}
    todo = [(0, len(points)-1)]
    while todo:
        lo, hi = todo.pop()
        x, y = points[lo]
        dx, dy = points[hi][0]-x, points[hi][1]-y
        denom = dx*dx + dy*dy or 1
        threshold, best = tolerance*tolerance, None
        for i in range(lo+1, hi):
            u, v = points[i][0]-x, points[i][1]-y
            t = min(1, max(0, (u*dx + v*dy)/denom))
            dist = (u-t*dx)**2 + (v-t*dy)**2
            if dist > threshold:
                threshold, best = dist, i
        if best is not None:
            keep.add(best)
            todo.extend([(lo,best),(best,hi)])
    selected = sorted(keep) if len(keep) >= 4 else range(len(points))
    return [[round(points[i][0],5),round(points[i][1],5)] for i in selected]


def shape(f, tolerance):
    g = f['geometry']
    polys = g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
    props = f['properties']
    return dict(code=str(props['adcode']), anchor=props.get('centroid') or props.get('center'),
                polygons=[[simplify(r, tolerance) for r in poly] for poly in polys])


def register(f, parent, level):
    p = f['properties']
    code = str(p['adcode'])
    assert code not in areas and code.isdigit() and len(code) in (5,6,8), code
    areas[code] = [p['name'], parent, level]
    return code


cities, outlines = [], []
for province in features('100000_full'):
    code = str(province['properties']['adcode'])
    outlines.append(shape(province, .012))
    if not code.isdigit():
        continue
    children = features(code)
    if children[0]['properties']['level']=='district':
        # Directly administered municipalities and SARs have no intermediate prefecture.
        register(province, 'CN', 'city')
        cities.append(shape(province,.01))
        for district in children:
            register(district,code,'district')
        save(out / (code+'.json'),[shape(f,.0007) for f in children])
        continue
    register(province,'CN','province')
    if code=='710000':
        # These two counties are already present in the Fujian source.
        children=[f for f in topology('country') if f['properties']['adcode'] not in ('09007','09020')]
    prefectures, direct = [], []
    for city in children:
        raw = str(city['properties']['adcode'])
        if (len(raw)==6 and raw[2:4]=='90') or city['properties']['name'].endswith('縣'):
            direct.append(city)
            continue
        prefectures.append(city)
        city_code = register(city,code,'city')
        cities.append(shape(city,.017))
        districts = (list(topology('towns-'+city_code)) if code=='710000' else
                     [f for f in features(city_code) if f['properties']['level']=='district'])
        if not districts:
            continue
        for district in districts:
            register(district,city_code,'district')
        save(out / (city_code+'.json'),[shape(f,.001) for f in districts])
    if direct:
        # This is a display group, not a valid scan location.
        group = code[:2]+'-direct'
        areas[group] = [province['properties']['name']+'直辖县级区划',code,'city']
        for district in direct:
            register(district,group,'district')
        save(out / (group+'.json'),[shape(f,.001) for f in direct])
        merged = dict(properties=dict(adcode=group),geometry=dict(type='MultiPolygon',
                      coordinates=[poly for f in direct for poly in shape(f,.003)['polygons']]))
        cities.append(shape(merged,.017))
        prefectures.append(merged)
    save(out / (code+'.json'),[shape(f,.003) for f in prefectures])

save(out / 'CN.json',dict(cities=cities, outlines=outlines))
countries = json.loads(subprocess.check_output(['node','-e',"""
const names=new Intl.DisplayNames('zh-CN',{type:'region'})
const rows=require('./src/assets/maps/world-lite.json').features.map(f=>f.properties['ISO3166-1-Alpha-2'])
console.log(JSON.stringify(Object.fromEntries([...rows,'NO'].filter(c=>/^[A-Z]{2}$/.test(c)&&!['HK','MO'].includes(c)).map(c=>[c,names.of(c)]))))
"""],cwd=hall))
save(hall.parent / 'shared/geography.json', dict(countries=countries,areas=areas))
print(len(countries),'world codes,',len(areas),'divisions,',len(cities),'national geometries')
