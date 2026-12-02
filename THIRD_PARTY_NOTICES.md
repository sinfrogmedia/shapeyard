# Third-party notices

Shapeyard is built on these open-source components. Their licences require their copyright notices to be kept with copies of the software, including the Docker image.

| Component | Used for | Licence |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) 0.170.0, including its examples (controls, loaders, exporters, geometries, TTFLoader, opentype.js build) | 3D rendering and file formats | MIT. opentype.js is also MIT. |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) 0.8.3 | Fast ray and overlap tests | MIT |
| [three-bvh-csg](https://github.com/gkjohnson/three-bvh-csg) 0.0.17 | Grouping / holes (CSG) | MIT |
| [manifold-3d](https://github.com/elalish/manifold) 3.5.5 | Cookie mode: joins each part into one watertight solid | Apache-2.0 |
| [SolidCraft](https://github.com/tangency-labs/solidcraft) 0.53.0 by Tangency Labs, the official web build, unmodified, served at `/cad/` | CAD mode | MIT OR Apache-2.0 (`solidcraft-LICENSE-MIT.txt`, `solidcraft-LICENSE-APACHE.txt`, `solidcraft-NOTICE.txt`, and its own third-party licences in `solidcraft-THIRD-PARTY-LICENSES.txt`). The SolidCraft name, logo and icons belong to SolidCraft and are under its separate brand licence. |
| three.js typeface fonts: Helvetiker, Optimer, Gentilis | Text shape | See `three/examples/fonts/LICENSE` in the three.js package |
| Droid Sans / Droid Serif / Droid Sans Mono (three.js examples) | Text shape | Apache 2.0 |
| [Fontsource](https://fontsource.org) packages: Fredoka (UI and text), Anton, Bebas Neue, Bungee, Luckiest Guy, Righteous, Orbitron, Black Ops One, Allerta Stencil, Stardos Stencil, Roboto Slab, Permanent Marker, Caveat, Pacifico, Lobster, Press Start 2P | Interface font and text shape fonts | SIL Open Font License 1.1 (Roboto Slab: Apache 2.0) |
| nginx, Node.js (Docker base images) | Serving the app and the accounts API | BSD-2-Clause (nginx), MIT (Node.js) |

The full licence texts ship inside each package (`node_modules/<package>/LICENSE`, or the `LICENSE` / `OFL.txt` files in the Fontsource packages).