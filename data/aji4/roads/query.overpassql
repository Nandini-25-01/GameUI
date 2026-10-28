[out:json][timeout:90];
way["highway"]["area"!="yes"]["highway"!~"^(proposed|construction|abandoned|platform)$"](22.65,70.34,22.84,70.56)->.roads;
rel(bw.roads)["type"="restriction"]->.restrictions;
(.roads;.restrictions;);
(._;>;);
out body qt;
