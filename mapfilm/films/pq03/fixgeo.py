# Jeddito "island": the Navajo Nation ring that sits inside the Hopi Reservation (Census TIGER). The chapter layer also includes land outside Hopi.
import json
p='films/pq03/geo.json'; g=json.load(open(p)); hb=g['hopi']['bbox']
isl=[r for r in g['nav']['rings'] if min(x for x,y in r)>hb[0] and max(x for x,y in r)<hb[2] and min(y for x,y in r)>hb[1] and max(y for x,y in r)<hb[3]]
assert len(isl)==1, len(isl)
xs=[x for x,y in isl[0]]; ys=[y for x,y in isl[0]]
g['jed']={'lon':-110.127,'lat':35.772,'rings':isl,'bbox':[min(xs),min(ys),max(xs),max(ys)]}
json.dump(g,open(p,'w')); print('jed island bbox',g['jed']['bbox'])
