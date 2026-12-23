# Bocian

A browser 3D viewer that turns OpenStreetMap data of a Polish village into a
place you can walk through and watch change. Seasons turn, weather leaves its
mark, plants grow and buildings age. Most OSM 3D viewers show a frozen city
from above. Bocian shows rural Poland from the ground, as it changes over time.

**The same crossroads in Miały through one year:**

<p>
  <img src="docs/screenshots/01-winter-village.webp" width="49%" alt="Winter: snow on every roof around the red-brick church, bare trees">
  <img src="docs/screenshots/17-spring-village.webp" width="49%" alt="Spring: blossoming trees by the church, green grass">
  <img src="docs/screenshots/19-summer-village.webp" width="49%" alt="Summer: full green crowns and a rain shower">
  <img src="docs/screenshots/24-autumn-village-dusk.webp" width="49%" alt="Autumn: orange crowns in low evening light">
</p>

- **Walkable.** Walk around on foot with physics collisions, open doors and go
  inside buildings. You can also switch to orbit and isometric cameras.
- **Living simulation.** A clock runs from 2026 to 2125 with four seasons and
  replayable weather (rain, drought, gale, flood, blizzard, thaw). Plants
  grow, lakes freeze, and buildings get renovations and decay. Your footprints
  trail behind you as you walk.
- **Made for rural Poland.** Buildings sit on GUGiK cadastral plots with
  gardens and outbuildings. EN57 and EN76 trains run on the electrified lines.
  Woodlands, shorelines and wildlife come from the local land cover.
- **Six styles.** European, Heritage, Diorama, Nordic, Abandoned and Rewilded
  styles all use the same geographic data.
- **No server.** It is a static site. A scene file you open stays in your
  browser's cache and is never uploaded.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/07-winter-village-dusk.webp" alt="At ground level in front of the church, a fox on the snow"></td>
    <td width="33%"><img src="docs/screenshots/08-winter-en57.webp" alt="EN57 and EN76 trains passing under the overhead wires in snow"></td>
    <td width="33%"><img src="docs/screenshots/09-blizzard-village.webp" alt="Blizzard over the village, lit windows and street lamps"></td>
  </tr>
  <tr>
    <td><b>On foot</b> in front of the church</td>
    <td><b>EN57 and EN76</b> under the wires</td>
    <td><b>Blizzard</b> over lit windows</td>
  </tr>
</table>

**[Browse all 24 full-HD screenshots](docs/screenshots/README.md)**: the
blizzard, fog during the thaw, the beaver bend in spring, the lake at summer
dusk. Map data: [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
SRTM and GUGiK.

Every view can be set from the URL, so you can share or bookmark a moment:

```text
?season=winter&style=Nordic&weather=blizzard&light=3
  → the demo village at night, snowed in, in the Nordic style
```

---

## Getting started

You need **Node.js 20.19+** (Vite 7 requires it) and a current desktop browser.

```sh
git clone git@github.com:akwiatkowski/bocian-engine.git
cd bocian-engine
npm install
npm run dev
```

Open the URL Vite prints (by default <http://localhost:5173>). The bundled
demo scene, **Miały** (1 km², 307 buildings), loads by itself.

> Press `?` (or the **?** button) for the full list of controls.

### Controls

| Action | Keys |
| --- | --- |
| Move / run | `W` `A` `S` `D` · `Shift` |
| Look around | drag · `Q` / `E` |
| Orbit / iso / walk camera | `O` / `I` / `F` |
| Open a nearby door | `X` |
| Enter or leave a cellar, well, bunker or culvert at a marked access point | `U` |
| Toggle the flashlight on foot | `L` |
| Day / dusk / night | `1` / `2` / `3` |
| Time & weather panel | `C` · play/pause `Space` · day `[` / `]` |
| Rain / natural weather | `R` |
| Inspect landscape (maps, plant data) | `M` |
| Graphics settings · frame rate | `G` · `P` |

To measure rendering on your map, open **Time & weather → Scenario lab** and
select **Benchmark · moving camera**. The report includes frame times, draw
calls, triangles and available memory metrics. Import an urban survey for the
city route; on small maps the last route covers the densest built-up block.

### URL options

| Parameter | Values |
| --- | --- |
| `season` | `spring`, `summer` (default), `autumn`, `winter` |
| `style` | `European` (default), `Heritage`, `Diorama`, `Nordic`, `Abandoned`, `Rewilded` |
| `weather` | `natural` (default), `rain`, `drought`, `gale`, `flood`, `blizzard`, `thaw` |
| `light` | `1` day, `2` dusk, `3` night; leave it out to follow the clock |
| `hours` | simulation time in hours from the start of 2026 |
| `fog` | fog density, `0`–`100` |
| `scene` | URL of another scene file (`.json` or `.json.gz`) |

### Your own place

Bocian reads scenes in the **render3d** format: gzipped JSON with buildings,
roads, rails, land cover, terrain and cadastral plots, in metres around a
centre point. You can open a scene file from the help dialog
(*Open another render3d scene*) or pass one with `?scene=`.

> The exporter that builds scenes from OSM, SRTM and GUGiK data is not
> published yet. For now, only the bundled Miały scene is available.

---

## Development

```sh
npm run build                 # type-check and build the static site into dist/
npm run preview               # serve the built site
node --test test/*.test.mjs   # run the test suite
```

The engine is written in TypeScript on [three.js](https://threejs.org/) (its
WebGPU renderer, which falls back to WebGL2) and
[Rapier](https://rapier.rs/) physics. The world is generated in a web worker,
so the page stays responsive while a scene loads.

## License

- **Code:** LGPL-3.0-only
- **Original artwork** (for example `public/stork.svg`): CC BY-SA 4.0
- **Demo scene** `public/mialy.json.gz`: contains © OpenStreetMap contributors
  data (ODbL 1.0), plus SRTM and GUGiK data under their own terms

See [LICENSE](LICENSE) for details.
