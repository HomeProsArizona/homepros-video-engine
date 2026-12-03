"""Build satellite mosaics from USGS National Map imagery (public domain) for the map films.
python3 tiles.py <out_dir> <name> <z> <lon0> <lat0> <lon1> <lat1>
Writes <out_dir>/<name>.jpg and appends {name, z, px, py, w, h} to <out_dir>/mosaics.json
(px, py = world pixel of the mosaic's top-left corner at zoom z, 256-px tiles, Web Mercator)."""
import sys, os, math, json, io, urllib.request, concurrent.futures as cf
from PIL import Image
URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'
CACHE = os.path.expanduser('~/lemo/geo/cache')
def tile_xy(lon, lat, z):
    n = 2 ** z; return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
def fetch(z, x, y):
    p = os.path.join(CACHE, str(z), str(x), f'{y}.jpg')
    if not os.path.exists(p):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        for k in range(3):
            try:
                req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers={'User-Agent': 'HomePros-map-film/1.0'})
                data = urllib.request.urlopen(req, timeout=30).read(); break
            except Exception as e:
                if k == 2: raise
        open(p, 'wb').write(data)
    return p
def main():
    out, name, z = sys.argv[1], sys.argv[2], int(sys.argv[3]); lon0, lat0, lon1, lat1 = map(float, sys.argv[4:8])
    xa, ya = tile_xy(lon0, lat1, z); xb, yb = tile_xy(lon1, lat0, z)
    X0, X1, Y0, Y1 = int(xa), int(xb), int(ya), int(yb)
    jobs = [(z, x, y) for x in range(X0, X1 + 1) for y in range(Y0, Y1 + 1)]
    with cf.ThreadPoolExecutor(8) as ex: paths = list(ex.map(lambda j: fetch(*j), jobs))
    W, H = (X1 - X0 + 1) * 256, (Y1 - Y0 + 1) * 256
    im = Image.new('RGB', (W, H))
    for (zz, x, y), p in zip(jobs, paths):
        try: im.paste(Image.open(p).convert('RGB'), ((x - X0) * 256, (y - Y0) * 256))
        except Exception: pass
    os.makedirs(out, exist_ok=True)
    im.save(os.path.join(out, name + '.jpg'), quality=88)
    mf = os.path.join(out, 'mosaics.json')
    M = json.load(open(mf)) if os.path.exists(mf) else []
    M = [m for m in M if m['name'] != name] + [{'name': name, 'z': z, 'px': X0 * 256, 'py': Y0 * 256, 'w': W, 'h': H}]
    json.dump(sorted(M, key=lambda m: (m['z'], m['name'])), open(mf, 'w'), indent=1)
    print(name, z, len(jobs), 'tiles', W, 'x', H)
main()
