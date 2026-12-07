#!/bin/sh
# /data = entrega (solo lectura), /out = trabajo, /jobs.tsv = clave<TAB>archivo<TAB>capa<TAB>agregarFID
set -eu
mkdir -p /out/p/geojson /out/p/gpkg /out/p/logs
while IFS="$(printf '\t')" read -r key file layer fid; do
  src="/data/$file"
  case "$file" in *.shp) layer=-;; esac
  if [ "$layer" != "-" ]; then
    ogrinfo -ro -so "$src" "$layer" > "/out/p/logs/$key.ogrinfo" 2>&1
    if [ "$fid" = 1 ]; then
      ogr2ogr -f GeoJSON -t_srs EPSG:4326 -dim XY -lco RFC7946=YES -lco WRITE_NAME=NO "/out/p/geojson/$key.geojson" "$src" -sql "SELECT fid AS fid_qgis, * FROM \"$layer\"" -nln "$key" > "/out/p/logs/$key.log" 2>&1
    else
      ogr2ogr -f GeoJSON -t_srs EPSG:4326 -dim XY -lco RFC7946=YES -lco WRITE_NAME=NO "/out/p/geojson/$key.geojson" "$src" "$layer" > "/out/p/logs/$key.log" 2>&1
    fi
    ogr2ogr -f GPKG "/out/p/gpkg/$key.gpkg" "$src" "$layer" -nln "$layer" >> "/out/p/logs/$key.log" 2>&1
  else
    ogrinfo -ro -so -al "$src" > "/out/p/logs/$key.ogrinfo" 2>&1
    ogr2ogr -f GeoJSON -t_srs EPSG:4326 -dim XY -lco RFC7946=YES -lco WRITE_NAME=NO "/out/p/geojson/$key.geojson" "$src" > "/out/p/logs/$key.log" 2>&1
  fi
  echo "$key: $(grep -c . "/out/p/logs/$key.log" || true) avisos"
done < /jobs.tsv
