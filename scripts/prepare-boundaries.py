"""Build or verify the local geoBoundaries India district drill-down data."""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".prepare-boundaries-cache"
OUTPUT = ROOT / "public" / "boundaries"
SNAPSHOT = "1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc"
BASE = f"https://www.geoboundaries.org/data/snapshots/{SNAPSHOT}/gbOpen/IND"
LAYERS = {
    # Label, vintage, geoBoundaries API count, actual pinned GeoJSON count.
    "ADM1": ("States and union territories", 2011, 36, 36),
    "ADM2": ("Districts", 2021, 736, 735),
    "ADM3": ("Subdistricts", 2018, 6836, 6820),
    "ADM4": ("Community development blocks", 2019, 7152, 7143),
}
SIMPLIFIED = {
    "ADM1": "c9a7c06e804b1c9693953d2be6375f26f452ba5ae799a9d407641bcd71b3f2f5",
    "ADM2": "1aee76dd861fb9e04102c0a6f05ff221e0aaf141c9a0fc5f0ebed9e9d96c3700",
    "ADM3": "23352a74d13f967e183bdbcab1dd1ead7c86ec0bd510759c186d59a95d9fc4ab",
    "ADM4": "f390132bfd96b2661542f07e70366c674bd97226bf96f73a132919db5d939b83",
}
FULL = {
    "ADM2": "f7d1fdc9f969f3d46866f9f10a5ea1a0f7c4e02bdc0e8cc32e390bbb7bf5d657",
    "ADM3": "1df8e2ecc2e9727f7c7d74a2c7eb967e4bc453fc55018466c36d9a4003733466",
    "ADM4": "dfc78b2a7fa9f118d7663c626cee34bd12767518ee1ceae3aca610cc8e8f5786",
}
FEATURE_ID = re.compile(r"[0-9]+B[0-9]+")


def source_url(layer, full=False):
    suffix = "" if full else "_simplified"
    return f"{BASE}/{layer}/geoBoundaries-IND-{layer}{suffix}.geojson"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(item):
    layer, full, checksum = item
    target = CACHE / (layer + ("-full" if full else "") + ".geojson")
    if target.exists() and digest(target) == checksum:
        return
    pending = target.with_suffix(".download")
    try:
        request = Request(source_url(layer, full), headers={"User-Agent": "geoBoundaries-static-site/1.0"})
        with urlopen(request, timeout=90) as response, pending.open("wb") as stream:
            shutil.copyfileobj(response, stream, 1024 * 1024)
        if digest(pending) != checksum:
            raise ValueError(f"Snapshot hash mismatch: {layer}, full={full}")
        pending.replace(target)
    finally:
        pending.unlink(missing_ok=True)


def read_upstream(layer, full=False):
    """Read the pinned GDAL GeoJSON export one feature at a time."""
    path = CACHE / (layer + ("-full" if full else "") + ".geojson")
    with path.open("rb") as stream:
        for line in stream:
            if line.startswith(b'{ "type": "Feature"'):
                yield json.loads(line.rstrip(b", \r\n"))


def area2(ring):
    # Translate before taking cross products to retain precision on tiny rings.
    u, v = ring[0]
    return sum((x - u) * (b - v) - (a - u) * (y - v) for (x, y), (a, b) in zip(ring, ring[1:]))


def normalize_ring(ring, ccw):
    points = []
    for x, y in ring:
        point = (round(x, 5) or 0, round(y, 5) or 0)
        if not points or point != points[-1]:
            points.append(point)
    if len(points) < 4 or not area2(points):
        points = ring
    signed_area = area2(points)
    if len(points) < 4 or points[0] != points[-1] or not signed_area:
        raise ValueError(f"Degenerate or unclosed upstream ring near {points[0]}")
    return points if (signed_area > 0) == ccw else points[::-1]


def polygons(geometry):
    kind, coordinates = geometry["type"], geometry["coordinates"]
    if kind == "Polygon":
        return [coordinates]
    if kind == "MultiPolygon":
        return coordinates
    raise ValueError(f"Unexpected geometry type: {kind}")


def feature_id(raw, layer):
    properties = raw["properties"]
    ident = properties["shapeID"]
    if not FEATURE_ID.fullmatch(ident) or properties["shapeType"] != layer or properties["shapeGroup"] != "IND":
        raise ValueError(f"Unexpected ID, country or layer: {properties}")
    return ident


def normalize(raw, layer):
    ident = feature_id(raw, layer)
    source = raw["properties"]
    name = (source.get("shapeName") or "").strip() or f"Unnamed ({ident})"
    properties = {"name": name}
    if source.get("shapeISO"):
        properties["code"] = source["shapeISO"]
    raw_geometry = raw["geometry"]
    parts = [[normalize_ring(ring, i == 0) for i, ring in enumerate(p)] for p in polygons(raw_geometry)]
    geometry = {"type": raw_geometry["type"], "coordinates": parts[0] if raw_geometry["type"] == "Polygon" else parts}
    return {"type": "Feature", "id": ident, "properties": properties, "geometry": geometry}


def bounds(ring):
    xs, ys = zip(*ring)
    return min(xs), min(ys), max(xs), max(ys)


def covers(box, x, y):
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]


def crossings(ring, y):
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > y) != (y1 > y):
            yield x0 + (y - y0) * (x1 - x0) / (y1 - y0)


def representative(geometry):
    """Find a wide interior interval on horizontal scanlines of the largest polygon."""
    for rings in sorted(polygons(geometry), key=lambda p: -abs(area2(p[0]))):
        _, low, _, high = bounds(rings[0])
        best = (0, None)
        for fraction in (0.5, 0.25, 0.75):
            y = low + (high - low) * fraction
            cuts = sorted(x for ring in rings for x in crossings(ring, y))
            for left, right in zip(cuts[::2], cuts[1::2]):
                if right - left > best[0]:
                    best = (right - left, ((left + right) / 2, y))
        if best[1] is not None:
            return best[1]
    raise ValueError("No interior scanline found")


def box_distance(box, x, y, x_scale):
    return (max(box[0] - x, 0, x - box[2]) * x_scale) ** 2 + max(box[1] - y, 0, y - box[3]) ** 2


def boundary_distance(rings, x, y, x_scale):
    best = math.inf
    for ring in rings:
        for (a, b), (c, d) in zip(ring, ring[1:]):
            dx, dy = (c - a) * x_scale, d - b
            ox, oy = (x - a) * x_scale, y - b
            length = dx * dx + dy * dy
            t = min(1, max(0, (ox * dx + oy * dy) / length)) if length else 0
            best = min(best, (ox - t * dx) ** 2 + (oy - t * dy) ** 2)
    return best


@dataclass
class ParentPart:
    ident: str
    rings: list
    box: tuple


class ParentIndex:
    def __init__(self, features):
        self.parts = []
        self.grid = defaultdict(list)
        for f in features:
            for rings in polygons(f["geometry"]):
                x0, y0, x1, y1 = box = bounds(rings[0])
                part = ParentPart(f["id"], rings, box)
                self.parts.append(part)
                for i in range(math.floor(x0), math.floor(x1) + 1):
                    for j in range(math.floor(y0), math.floor(y1) + 1):
                        self.grid[i, j].append(part)

    def find(self, point):
        x, y = point
        x_scale = math.cos(math.radians(y))
        inside = defaultdict(list)
        for part in self.grid.get((math.floor(x), math.floor(y)), ()):
            if covers(part.box, x, y) and sum(
                cut > x for ring in part.rings for cut in crossings(ring, y)
            ) % 2:
                inside[part.ident].append(part)
        if len(inside) == 1:
            return next(iter(inside)), "contained", None
        if inside:
            # Prefer greater interior clearance where parent geometries overlap.
            matched = min(
                inside,
                key=lambda ident: (
                    -max(boundary_distance(part.rings, x, y, x_scale) for part in inside[ident]),
                    ident,
                ),
            )
            return matched, "overlap", sorted(inside)
        best = (math.inf, "")
        for lower, _, part in sorted(
            (box_distance(part.box, x, y, x_scale), i, part) for i, part in enumerate(self.parts)
        ):
            if lower > best[0]:
                break
            best = min(best, (boundary_distance(part.rings, x, y, x_scale), part.ident))
        return best[1], "nearest", round(math.sqrt(best[0]) * 111.2, 2)


def load_layer(layer):
    expected = LAYERS[layer][3]
    features = {}
    for raw in read_upstream(layer):
        f = normalize(raw, layer)
        if f["id"] in features:
            raise ValueError(f"Duplicate simplified ID: {f['id']}")
        features[f["id"]] = f
    if layer not in FULL:
        if len(features) != expected:
            raise ValueError(f"{layer}: expected {expected}, found {len(features)}")
        return features, []
    full_ids, recovered = set(), []
    for raw in read_upstream(layer, full=True):
        ident = feature_id(raw, layer)
        if ident in full_ids:
            raise ValueError(f"Duplicate full ID: {ident}")
        full_ids.add(ident)
        if ident not in features:
            features[ident] = normalize(raw, layer)
            recovered.append(ident)
    if len(full_ids) != expected or features.keys() != full_ids:
        raise ValueError(f"{layer}: full and simplified upstream sets do not reconcile ({len(full_ids)} full, {len(features)} combined)")
    return features, sorted(recovered)


def audit_assignments(items, index, groups):
    counts = Counter()
    exceptions = []
    for f, point in items:
        ident, method, detail = index.find(point)
        counts[method] += 1
        groups[ident].append(f)
        if method != "contained":
            key = "distanceKm" if method == "nearest" else "candidates"
            exceptions.append({"id": f["id"], "name": f["properties"]["name"], "parent": ident, "method": method, key: detail})
    return dict(counts), sorted(exceptions, key=lambda row: row["id"])


def metadata(layer):
    label, year, _, _ = LAYERS[layer]
    state = layer == "ADM1"
    source = "DataMeet India community" if state else "Pathways Data Pvt. Ltd., lgdirectory.gov.in"
    return {
        "id": layer, "label": label, "year": year, "source": f"geoBoundaries gbOpen / {source}",
        "license": "Creative Commons Attribution 2.5 India (CC BY 2.5 IN)" if state else "Open Data Commons Open Database License 1.0",
        "url": source_url(layer),
        "licenseUrl": "https://creativecommons.org/licenses/by/2.5/in/" if state else "https://opendatacommons.org/licenses/odbl/1-0/",
    }


def write_json(relative, value, pretty=False):
    path = OUTPUT / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, allow_nan=False, indent=2 if pretty else None, separators=None if pretty else (",", ":"))
        stream.write("\n")


def emit(layer, groups):
    files = {}
    for ident, features in sorted(groups.items()):
        relative = f"{layer.lower()}/{ident}.geojson"
        write_json(relative, {"type": "FeatureCollection", "features": sorted(features, key=lambda f: f["id"])})
        files[ident] = relative
    return files


def build():
    CACHE.mkdir(parents=True, exist_ok=True)
    downloads = [(layer, False, sha) for layer, sha in SIMPLIFIED.items()]
    downloads += [(layer, True, sha) for layer, sha in FULL.items()]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(download, downloads))
    layers = list(LAYERS)
    catalog = {"layers": [metadata(layer) for layer in layers], "files": {}}
    audit = {"snapshot": SNAPSHOT, "layers": {}}
    states, recovered = load_layer("ADM1")
    state_index = ParentIndex(states.values())
    catalog["files"]["ADM1"] = emit("ADM1", {"india": states.values()})
    audit["layers"]["ADM1"] = {"features": len(states), "files": 1, "apiCount": LAYERS["ADM1"][2], "recoveredFromFull": recovered}
    for layer in layers[1:]:
        groups = defaultdict(list)
        national = {}
        features, recovered = load_layer(layer)
        parents, index = (states, state_index) if layer == "ADM2" else (districts, district_index)
        items = ((f, representative(f["geometry"])) for _, f in sorted(features.items()))
        counts, exceptions = audit_assignments(items, index, groups)
        scope = {}
        allowed = parents.keys()
        if layer == "ADM2":
            districts = features
            district_index = ParentIndex(districts.values())
            for state_id, state_districts in groups.items():
                for f in state_districts:
                    f["properties"]["parentStateId"] = state_id
            national = emit(layer, {"india": districts.values()})
            scope = {"nationalFile": national["india"]}
        catalog["files"][layer] = {**national, **emit(layer, groups)}
        audit["layers"][layer] = {
            **scope, "features": sum(map(len, groups.values())), "files": len(groups), "apiCount": LAYERS[layer][2],
            "recoveredFromFull": recovered, "assignments": counts, "assignmentExceptions": exceptions,
            "parentsWithoutFeatures": sorted(allowed - groups.keys()),
        }
    write_json("audit.json", audit, pretty=True)
    write_json("catalog.json", catalog, pretty=True)
    verify()


def read_json(relative):
    return json.loads((OUTPUT / relative).read_text(encoding="utf-8"))


def verify():
    catalog, audit = read_json("catalog.json"), read_json("audit.json")
    layers = [row["id"] for row in catalog["layers"]]
    if layers != list(LAYERS) or catalog["layers"] != [metadata(layer) for layer in layers]:
        raise ValueError("Unexpected catalog layers or provenance")
    if set(catalog["files"]) != set(layers) or audit["snapshot"] != SNAPSHOT or set(audit["layers"]) != set(layers):
        raise ValueError("Catalog and audit layers do not match")
    all_ids, largest, total_bytes = {}, {}, 0
    district_features = {}
    tamil_nadu = None
    for layer in layers:
        paths = catalog["files"][layer]
        if layer == "ADM2":
            paths = {ident: path for ident, path in paths.items() if ident != "india"}
        parents = {"india"} if layer == "ADM1" else all_ids["ADM1" if layer == "ADM2" else "ADM2"]
        report = audit["layers"][layer]
        if not paths or paths.keys() - parents or sorted(parents - paths.keys()) != report.get("parentsWithoutFeatures", []):
            raise ValueError(f"Unexpected parent IDs or coverage: {layer}")
        all_ids[layer] = seen = set()
        published_parent = {}
        largest[layer] = 0
        for ident, relative in paths.items():
            if relative != f"{layer.lower()}/{ident}.geojson":
                raise ValueError(f"Unexpected shard path: {relative}")
            size = (OUTPUT / relative).stat().st_size
            total_bytes += size
            largest[layer] = max(largest[layer], size)
            shard = read_json(relative)
            if shard["type"] != "FeatureCollection" or not shard["features"]:
                raise ValueError(f"Empty or invalid shard: {relative}")
            ids_in_shard = set()
            for f in shard["features"]:
                fid = f["id"]
                props = f["properties"]
                if f["type"] != "Feature" or not isinstance(fid, str) or not FEATURE_ID.fullmatch(fid) or fid in seen or not props["name"]:
                    raise ValueError(f"Duplicate or invalid feature in {relative}: {fid}")
                seen.add(fid)
                ids_in_shard.add(fid)
                published_parent[fid] = ident
                if layer == "ADM2":
                    if props.get("parentStateId") != ident:
                        raise ValueError(f"Wrong district parent state in {relative}: {fid}")
                    district_features[fid] = f
                for rings in polygons(f["geometry"]):
                    for i, ring in enumerate(rings):
                        signed_area = area2(ring)
                        if len(ring) < 4 or ring[0] != ring[-1] or not signed_area or (signed_area > 0) != (i == 0):
                            raise ValueError(f"Invalid ring closure or winding in {relative}: {fid}")
                if layer == "ADM1" and props.get("code") == "IN-TN":
                    tamil_nadu = fid
            if layer == "ADM2" and ident == tamil_nadu:
                tamil_districts = ids_in_shard
        expected = LAYERS[layer][3]
        if len(seen) != expected or report["features"] != expected or len(paths) != report["files"] or report["apiCount"] != LAYERS[layer][2] or set(report["recoveredFromFull"]) - seen:
            raise ValueError(f"{layer}: expected {expected} features, found {len(seen)} in {len(paths)} shards")
        if layer != "ADM1":
            counts = report["assignments"]
            exceptions = report["assignmentExceptions"]
            if sum(counts.values()) != expected:
                raise ValueError(f"{layer}: assignment counts do not match published IDs")
            if Counter(row["method"] for row in exceptions) != Counter({k: v for k, v in counts.items() if k in {"nearest", "overlap"}}):
                raise ValueError(f"{layer}: assignment exception counts do not match")
            if len({row["id"] for row in exceptions}) != len(exceptions) or any(
                published_parent.get(row["id"]) != row["parent"] for row in exceptions
            ):
                raise ValueError(f"{layer}: assignment exceptions do not match published shards")
        print(f"{layer}: {len(seen):,} features, {len(paths):,} files, largest {largest[layer]:,} bytes")
    national = catalog["files"]["ADM2"].get("india")
    if national != "adm2/india.geojson" or audit["layers"]["ADM2"]["nationalFile"] != national:
        raise ValueError("Missing national ADM2 collection")
    national_collection = read_json(national)
    if national_collection != {"type": "FeatureCollection", "features": [district_features[k] for k in sorted(district_features)]}:
        raise ValueError("National ADM2 collection does not match state shards")
    national_size = (OUTPUT / national).stat().st_size
    total_bytes += national_size
    print(f"ADM2 national: {national_size:,} bytes (same district IDs)")
    print(f"Total GeoJSON: {total_bytes:,} bytes")
    district = next(
        f for f in read_json(catalog["files"]["ADM2"][tamil_nadu])["features"]
        if f["properties"]["name"].casefold() == "coimbatore"
    )
    detail = [
        f"{layer} {len(read_json(catalog['files'][layer][district['id']])['features'])}"
        for layer in layers[2:] if district["id"] in catalog["files"][layer]
    ]
    print(f"Tamil Nadu: {len(tamil_districts)} districts; Coimbatore: {', '.join(detail)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="validate existing published assets without downloading")
    args = parser.parse_args()
    if args.verify:
        verify()
    else:
        build()
