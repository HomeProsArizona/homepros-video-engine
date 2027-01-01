"""Boundaries + close-up imagery for one map film.
python3 tools/geo.py films/<id>
Reads films/<id>/film.json "geo" (key -> {kind, name, lon?, lat?, detail?}), queries Census TIGERweb, writes films/<id>/geo.json
and the close-up mosaics into maps/ (shared cache), listing the mosaic names the film needs in films/<id>/maps.json.
kinds: place (incorporated place or CDP), county, lake (areal hydrography), park (NPS area), point (lon/lat only)."""
import sys, os, json, math, subprocess, urllib.request, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
B = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb'
LAYERS = {
    'place': [(B + '/Places_CouSub_ConCity_SubMCD/MapServer/18', "STATE='04' AND NAME IN ({n})"),
              (B + '/Places_CouSub_ConCity_SubMCD/MapServer/19', "STATE='04' AND NAME IN ({n})")],
    'county': [(B + '/State_County/MapServer/37', "STATE='04' AND NAME IN ({n})")],
    'lake': [(B + '/Hydro/MapServer/1', "NAME IN ({n})")],
    'park': [(B + '/tigerWMS_PhysicalFeatures/MapServer/17', "NAME IN ({n})")],
    'res': [(B + '/AIANNHA/MapServer/2', "NAME IN ({n})")],
    'tribsub': [(B + '/AIANNHA/MapServer/1', "NAME IN ({n})")],
}
AZ_ENV = '-115.0,31.2,-108.9,37.1'
def q(url, where, off):
    p = {'where': where, 'outFields': '*', 'outSR': '4326', 'maxAllowableOffset': str(off), 'f': 'geojson',
         'geometry': AZ_ENV, 'geometryType': 'esriGeometryEnvelope', 'inSR': '4326', 'spatialRel': 'esriSpatialRelIntersects'}
    r = urllib.request.urlopen(url + '/query?' + urllib.parse.urlencode(p), timeout=60).read()
    return json.loads(r).get('features', [])
def rings_of(g):
    polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    return [[[round(x, 5), round(y, 5)] for x, y in ring] for poly in polys for ring in poly]
def bbox(rings):
    xs = [p[0] for r in rings for p in r]; ys = [p[1] for r in rings for p in r]
    return min(xs), min(ys), max(xs), max(ys)
def main():
    fd = sys.argv[1]; F = json.load(open(os.path.join(fd, 'film.json')))
    out, maps = {}, set(F.get('maps', []))
    for key, s in F['geo'].items():
        kind = s['kind']
        if kind == 'point':
            out[key] = {'lon': s['lon'], 'lat': s['lat'], 'rings': []}
        else:
            off = {'place': .0003, 'county': .003, 'lake': .0003, 'park': .002, 'res': .002, 'tribsub': .0003}[kind]
            feats = []
            for url, w in LAYERS[kind]:
                feats += q(url, w.format(n="'" + s['name'].replace("'", "''") + "'"), off)
                if feats: break
            if not feats: raise SystemExit(f'no geometry for {key}: {s}')
            rings = [r for f in feats for r in rings_of(f['geometry'])]
            pr = feats[0]['properties']
            lat = float(pr.get('INTPTLAT') or pr.get('CENTLAT')); lon = float(pr.get('INTPTLON') or pr.get('CENTLON'))
            if 'lon' in s: lon, lat = s['lon'], s['lat']
            out[key] = {'lon': lon, 'lat': lat, 'rings': rings}
        g = out[key]
        x0, y0, x1, y1 = bbox(g['rings']) if g['rings'] else (g['lon'] - .03, g['lat'] - .03, g['lon'] + .03, g['lat'] + .03)
        g['bbox'] = [x0, y0, x1, y1]
        w = max(x1 - x0, y1 - y0)
        levels = s.get('detail') or ([] if w > 1.2 else [11, 13] if w > .08 else [11, 13, 15])
        for z in levels:
            pad = {11: .5, 13: .2, 15: .25}.get(z, .3) * w + {11: .05, 13: .01, 15: .004}.get(z, .01)
            name = f'z{z}-{F["id"]}-{key}'
            if not os.path.exists(os.path.join(ROOT, 'maps', name + '.jpg')):
                subprocess.run([sys.executable, os.path.join(HERE, 'tiles.py'), os.path.join(ROOT, 'maps'), name, str(z),
                                str(x0 - pad), str(y0 - pad), str(x1 + pad), str(y1 + pad)], check=True)
            maps.add(name)
    json.dump(out, open(os.path.join(fd, 'geo.json'), 'w'))
    json.dump(sorted(maps), open(os.path.join(fd, 'maps.json'), 'w'))
    print('geo', list(out), 'maps', len(maps))
main()
