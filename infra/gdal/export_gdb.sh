#!/usr/bin/env bash
set -euo pipefail

# Conversion d'un GeoPackage RGCS (.gpkg) en File Geodatabase Esri (.gdb zippé) via GDAL/ogr2ogr
INPUT_GPKG="${1:-/data/rgcs.gpkg}"
OUTPUT_DIR="${2:-/data/RGCS_Senelec.gdb}"
TARGET_SRS="${3:-EPSG:32628}"

rm -rf "$OUTPUT_DIR" "${OUTPUT_DIR}.zip"
ogr2ogr -f "OpenFileGDB" -t_srs "$TARGET_SRS" "$OUTPUT_DIR" "$INPUT_GPKG"
zip -r -q "${OUTPUT_DIR}.zip" "$OUTPUT_DIR"
echo "File Geodatabase générée : ${OUTPUT_DIR}.zip ($TARGET_SRS)"
