/** Local-only Android fallback asset. Usage from the repo root:
 * node mobile/android/tools/generate-natural-earth.mjs <web checkout with locked node_modules>
 * No network, third-party URLs at runtime, or sample-trip coordinates.
 */
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

if (process.argv.length !== 3) throw new Error("Provide the Morrovia web checkout with locked node_modules.");
const source = resolve(process.argv[2]);
const require = createRequire(resolve(source, "package.json"));
const packageVersion = JSON.parse(await readFile(require.resolve("world-atlas/package.json"), "utf8")).version;
if (packageVersion !== "2.0.2") throw new Error("Review Natural Earth version before regenerating this asset.");
const { feature } = require("topojson-client");
const { geoEquirectangular, geoStream } = await import(pathToFileURL(require.resolve("d3-geo")).href);
const world = JSON.parse(await readFile(require.resolve("world-atlas/countries-50m.json"), "utf8"));
const countries = feature(world, world.objects.countries);

// D3 does spherical seam and pole clipping before quantisation, preserving polygon
// holes and preventing a ring from becoming a line across the planet.
const degrees = geoEquirectangular().scale(180 / Math.PI).translate([0, 0]).precision(0);
const polygons = [];
let polygon, current;
const clip = degrees.stream({
  polygonStart() { polygon = []; },
  polygonEnd() {
    // Seam clipping may emit several disjoint exteriors for one country.
    const rings = polygon.filter(Boolean);
    if (rings.length) polygons.push(rings);
    polygon = undefined;
  },
  lineStart() { current = []; },
  lineEnd() {
    if (polygon) {
      const first = current[0];
      const last = current.at(-1);
      if (first && first[0] === last[0] && first[1] === last[1]) current.pop();
      const signedArea = current.reduce((sum,[x,y],i) => {
        const [nx,ny] = current[(i + 1) % current.length];
        return sum + x * ny - nx * y;
      }, 0);
      polygon.push(current.length >= 3 && signedArea !== 0 ? current : null);
    }
    current = undefined;
  },
  point(x, y) {
    if (!current) return;
    const point = [Math.round(x * 100), Math.round(-y * 100)];
    if (!point.every(Number.isInteger) || Math.abs(point[0]) > 18000 || Math.abs(point[1]) > 9000)
      throw new Error("Outside Natural Earth grid");
    const last = current.at(-1);
    if (!last || point[0] !== last[0] || point[1] !== last[1]) current.push(point);
  },
  sphere() { throw new Error("Expected countries, not a bare sphere"); },
});
geoStream(countries, clip);

const count = polygons.reduce((n,p) => n + p.reduce((m,r) => m + r.length,0),0);
if (polygons.length < 500 || polygons.length > 4096 || count > 110000) throw new Error("Unexpected Natural Earth size.");
// NE50 v1: unsigned short polygon count; then ring count, point count and signed
// WGS84 [lon,lat] hundredths of a degree (big-endian deltas mod 2¹⁶ from zero).
// Ring closing point implied.
let offset = 0;
const binary = Buffer.alloc(6 + polygons.length * 2 +
  polygons.reduce((n,p) => n + p.length * 2,0) + count * 4);
offset = binary.write("NE50", offset, 4, "ascii");
const size = n => { offset = binary.writeUInt16BE(n, offset); };
size(polygons.length);
for (const rings of polygons) {
  size(rings.length);
  for (const ring of rings) {
    size(ring.length);
    let lastX = 0, lastY = 0;
    for (const [x,y] of ring) {
      offset = binary.writeUInt16BE((x - lastX) & 0xffff, offset);
      offset = binary.writeUInt16BE((y - lastY) & 0xffff, offset);
      lastX = x;
      lastY = y;
    }
  }
}
if (offset !== binary.length) throw new Error("Unexpected encoded length");
const data = gzipSync(binary, { level: 9 });
if (data.length >= 290000) throw new Error("Bundled map asset exceeded byte budget.");
const assets = new URL("../app/src/main/assets/map/", import.meta.url);
await writeFile(new URL("natural-earth-50m.bin.gz", assets), data);
console.log(`${polygons.length} Natural Earth polygons, ${count} points, ${data.length} bytes`);
