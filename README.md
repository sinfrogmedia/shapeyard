# Shapeyard

Made by **FrogPrints** · follow on TikTok: [@frog3dprints](https://www.tiktok.com/@frog3dprints)

A self-hosted, browser-based modeler for 3D-printable parts, with four kinds of project:

- **Shapes:** build parts by stacking basic shapes, turning some into holes, and grouping them. Grouping does real CSG (solid geometry) work: it merges the solids and cuts the holes out.
- **CAD:** parametric CAD (sketches, constraints, extrudes, fillets, a history timeline), powered by [SolidCraft](https://github.com/tangency-labs/solidcraft).
- **Cookie:** turn a picture or a basic shape into cookie cutters, imprint cutters, stamps, stencils, texture rollers and more.
- **Sculpt:** shape digital clay with brushes, symmetry, a lasso, stamps and paint, in the spirit of Nomad Sculpt, then print it in one colour or several.

It works with a mouse and on phones and tablets, and exports 3MF files that open straight in slicers such as OrcaSlicer. See [CHANGELOG.md](CHANGELOG.md) for what's new.

> **Licence:** free for personal, hobby and other noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use, including hosting it as a service, needs written permission from FrogPrints. See [Licence](#licence).

## Run it

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```sh
docker compose up -d --build
```

Then open <http://localhost:8743>. To use another port, set `SHAPEYARD_PORT`:

```sh
SHAPEYARD_PORT=9000 docker compose up -d        # bash
$env:SHAPEYARD_PORT=9000; docker compose up -d  # PowerShell
```

Two containers run: **shapeyard** (nginx serving the app) and **shapeyard-api** (a small Node service that stores accounts and designs in SQLite, in the `shapeyard_shapeyard-data` volume). All libraries and fonts are bundled at build time, so it runs fully offline on your LAN.

## Accounts

- Everyone signs in with **email and password** (8+ characters). The **first account created becomes the admin**.
- Normal accounts can keep **20 designs**; admins are unlimited. Designs autosave to the account, so they follow you to any device. An empty new design doesn't use a slot until you add something to it.
- **Admin → Users** (account menu, top right): see every account and how many designs it has, change one person's limit, make someone an admin, reset a password, or delete an account.
- Designs saved in a browser before accounts existed show up under *Your designs* with a **Move to my account** button.
- Settings go in a `.env` file next to `docker-compose.yml` (copy `.env.example`), or in environment variables:

| Variable | Default | What it does |
| --- | --- | --- |
| `SHAPEYARD_DESIGN_LIMIT` | `20` | Designs per normal account |
| `SHAPEYARD_ALLOW_SIGNUP` | `true` | `false` stops new sign-ups |
| `SHAPEYARD_ADMIN_EMAILS` | (empty) | Comma-separated emails that are always admins |
| `SHAPEYARD_GOOGLE_CLIENT_ID` | (empty) | Turns on **Sign in with Google** |

- **Google sign-in** needs an OAuth *Web client ID* from Google Cloud Console (APIs & Services → Credentials), with your site's address under *Authorized JavaScript origins*. Google only accepts `https://` addresses or `http://localhost`, so it won't work at `http://192.168.x.x`; put Shapeyard behind HTTPS (for example a domain with a reverse proxy, or Tailscale/Cloudflare Tunnel) first.
- Back up accounts and designs: `docker run --rm -v shapeyard_shapeyard-data:/data -v ${PWD}:/out alpine cp /data/shapeyard.db /out/`
- There's no email sending, so "forgot password" is handled by an admin resetting it.

## Projects: Shapes, CAD, Cookie and Sculpt

**New design** (in *Your designs*, or Ctrl+K) asks what to make, and each project stays that kind. The top bar shows the kind, and the address follows it: `/`, `/cad`, `/cookie`, `/sculpt`. **Export** (top right) saves what the current project makes as 3MF with colours, STL or OBJ.

- **CAD** is [SolidCraft](https://github.com/tangency-labs/solidcraft) by Tangency Labs, embedded unmodified in Shapeyard's colours. The CAD model is saved inside the design. The image build downloads the official SolidCraft web build (pinned version, checked against its SHA-256) and serves it at `/cad/`. It runs in the same container, and SolidCraft's files aren't stored in this repository. It needs a browser with WebGPU or WebGL2, and the first load is a large download.
- **Cookie** makes:
  - cutters, imprint cutters, stamps and cutter + stamp sets
  - sandwich cutters, cake pop molds and texture rollers
  - stencils, practice cookies and cake toppers
  - sets (one per shape in a picture), multi-cutters and mirrored pairs

  It has blade, handle, imprint, stamp and text settings (text round the handle, name plates), a picture editor, and your own defaults and named profiles. Blades have smooth sloped cutting edges, and every part is one watertight solid (manifold-3d).
- **Sculpt** starts from a ball of clay (or a block, cylinder, ring or capsule, an imported STL/OBJ, or one of your Shapes designs) and shapes it with brushes. Drag on the clay to sculpt and around it to turn the view.
  - Brushes: clay, draw, inflate, smooth, flatten, crease, pinch, grab, mask (masked clay is protected) and paint. Hold Ctrl to dig in, Shift to smooth.
  - Brush size in screen pixels, strength, undo/redo (Ctrl+Z / Ctrl+Y). Letters pick brushes (C, D, I, S, T, E, P, G, M, B for Paint, L for Lasso, and V for Pieces).
  - **Symmetry:** mirror left/right (X), front/back (Y) and top/bottom (Z), and radial copies (up to 16) around the middle. Every brush, the lasso and the brush rings follow it.
  - **Add detail where you brush:** splits the triangles under the brush as you sculpt (longest edges first, the new points lifted onto the curve), so small brushes get fine detail without a Remesh. *Brush detail* sets how fine.
  - Hold F and move the mouse to change the brush size (Shift+F: strength); `[` and `]` work too. With a drawing tablet, pen pressure changes the size and strength (each can be turned off).
  - **Brush edge** (smooth, round, sharp or flat) and **stamps**: scales, skin pores, fabric, rock, rivets, bricks, or *your own picture* (light parts press in the most, and it tiles). Clay, Draw, Inflate, Flatten, Mask and Paint press the pattern in, lined up from stroke to stroke, at a size you set.
  - **Paint:** seven colours plus the clay colour, all editable and saved in the design. Painted sculpts export as a multi-colour 3MF with a colour per triangle, which Bambu Studio, OrcaSlicer and PrusaSlicer read as painted filaments (colour n = filament n). Number keys 1 to 7 pick a colour.
  - **Lasso:** draw round an area to mask it, paint it, cut it away or keep only it. It goes right through the clay. Cuts come out as a closed solid, with the cut face flat on the lasso's sides.
  - **Pieces:** add a ball, block, cylinder, ring or capsule as its own piece, then move, turn or resize it with handles. Duplicate it, make a mirrored copy on the other side, or delete it. **Merge pieces** joins overlapping pieces into one solid. **Shell from the mask** makes a new piece, a skin of a set thickness over the masked clay (armour, clothes, a helmet).
  - **Remesh** rebuilds the surface with even triangles from voxels and puts it back on the shape, so stretched areas take detail again and the result is one closed solid for printing. **Reduce** takes triangles away where the surface is plain (quadric edge collapse) and keeps them where there's detail; masked clay and painted borders are left alone.
  - **Look:** clay, red wax, white plaster, jade or chrome (matcaps drawn in code, no image files). It only changes the view. A **reference picture** can sit over or behind the clay, with its see-through, size and position set; it's saved in the design.
  - **Size for printing** scales it to a height in mm. **Make the bottom flat** cuts a set amount off the bottom (previewed in red) so it sits flat on the bed.
  - **Hollow it out** leaves walls of a set thickness and empties the inside (distance field on the voxel grid), with an optional drain hole straight down, to save material.
  - **Check for problems** marks overhangs steeper than 45° in red and walls thinner than a set thickness in yellow.
  - *Sculpt a copy of this design* (Ctrl+K, in a Shapes design) turns the design into clay in a new Sculpt project.
  - The sculpt is saved inside the design, compressed (16-bit positions, delta-coded triangles, gzip), with its mask, paint, colours and reference picture.

## Features (Shapes)

- **Shapes** (51, in collapsible groups with a search box):
  - **Basic:** box, rounded box (each corner its own radius, top and bottom fillets), cylinder, ellipse, capsule, prism, sphere, dome, cone, curved cone, pyramid, wedge, cove, roof, round roof, paraboloid, torus, sector, star, heart.
  - **Vessels, tubes and transitions:** tube, loft (square to round and so on, with twist), bent tube (solid or hollow), vase (profiles, sides, flutes, twist), plant pot (rim, drainage hole), lampshade (pleats).
  - **Text and helpers:** 3D text, and a **ruler** with mm and inch scales that redraw as you resize it. The ruler is for measuring only and never exports or prints.
  - **Holes and cut-outs:** box, cylinder, sphere, hex, cone and text holes, counterbore, countersink, teardrop (prints without support), port opening, heat-set thread insert pocket, magnet pocket.
  - **Connections:** thread (bolt, threaded rod or nut, with fit clearance), finishing washer, print-in-place hinge, dovetail.
  - **Enclosure parts:** screw boss with ribs, snap-fit hook, rib.
  - **Mechanics:** spring, gear, Hirth joint, GT2 pulley.
- **Shape modifiers** (inspector, on any part, groups included): **taper** the top, **twist and lean**, **slope along** one end (with curve), **narrow along** one end (with start point and curve), and **surface textures** (honeycomb, knurl, ribs, rings, bumps, waves, bricks, basket weave, grip lines) cut in or raised out, on the sides, sides and top, or everywhere. The **gear** is an involute spur gear set by module, tooth count, pressure angle and bore. The **coil spring** is set by turns and wire diameter. Each shape has its own parameters.
- **Operations** (Modify menu, right-click, or Ctrl+K):
  - **Intersect** keeps only the overlap. **Hull** wraps the shapes in a convex skin.
  - **Hollow** has a wall thickness and an open top, open bottom, or sealed option.
  - **Split** cuts with a plane on X, Y or Z, optionally pulling the halves apart.
  - **Pattern** makes a row, grid or circle of copies.
  - **Scale by percent** works together or per object.
  - **Make lid** builds a box lid with a lip, wall and fit clearance.
  - **Spread evenly** puts equal gaps between parts.
  - These all build normal groups, so you can ungroup them and edit the pieces.
- **Checks:** a section view cuts along Z (layers), X or Y. Overhangs steeper than 45° can be highlighted. The app warns about floating parts and parts off the bed, and shows volume, weight and metres of filament.
- **Views:** six standard views on keys 1–6 (Shift also zooms to the selection), plus perspective or orthographic.
- **Command search** (Ctrl+K) finds every command and shape, and **right-click** (without dragging) opens a context menu.
- **Handles:**
  - White corner squares resize width and depth; side squares (and the small squares in the middle of the bottom edges) resize one side; the top square sets the height.
  - Shift keeps proportions and Alt resizes from the centre.
  - Dimension lines appear while you hover or drag, and you can click a number to type an exact size.
  - Arc grips (coloured by axis: X red, Y green, Z blue) open a **rotation wheel**. A part turned only about Z keeps its handles on its own box; once it is tilted, the handles sit on a snug grid-aligned box and rotation uses the grid axes. The Z wheel lies flat on the footprint. On the inner ring it snaps to your rotation step (Shift = 45°); move out to the outer ring for 1° steps. The blue arrow above lifts the part.
  - **Smart snapping:** dragging or resizing lines a part's edges and centre up with other parts and the bed, shown by pink guides. Hold **Ctrl** to turn it off.
  - While placing a new part, middle-drag pans and right-drag orbits.
  - Hold **Shift while dragging** a part to lock it to the direction you're moving most.
  - When a part is off the bed, its shadow shows on the bed with its **height above the bed**; click the number to type a new height (Tab goes on to the width).
- **XYZ arrows** are optional (button or **X**) and work alongside the handles.
- **Slice preview** (bottom bar, gear for settings) shows what a slicer lays down on each layer:
  - outer and inner walls, top and bottom skin
  - infill: grid, lines, triangles, cubic or gyroid, at any density
  - supports: touching the build plate only, or everywhere, with overhang angle, density and XY gap; green columns show them in 3D
- **Toolbar row:** show all, group, ungroup, **Align**, mirror, place on a face, ruler, workplane, drop to bed.
- **Align** (button or **L**): coloured dots on dashed guides for each axis (left / centre / right, front / centre / back, bottom / middle / top). Hover a dot to preview, click to apply. Click one of the selected parts first to make it the **key part**: it stays put (glowing gold) and the others line up to it. With one part selected, the dots line it up with the bed.
- **Shape properties:** cylinder and prism have Bevel and Segments; box has Radius and Steps. Sliders show their value in a bubble, and you can double-click to type one.
- **CAD tools:** draw boxes and cylinders straight onto the workplane (drag a footprint, pull up the height) with live dimensions. Put the **workplane** on any face to build on walls or tops. The **ruler** measures point to point, snapping to corners. There's also an orthographic camera.
- **Holes and groups:** any shape can be a hole. Grouping unions the solids and subtracts the holes, using three-bvh-csg. Groups can be nested and ungrouped again. There are two kinds: **Group, one colour** (Ctrl+G) merges everything into one solid, and **Group, keep colours** (toolbar, right-click menu or Ctrl+K) bundles parts without merging them, so each keeps its colour. A group's properties can switch it between the two. Parts made by Image to print group instantly either way. A colour group exports to 3MF as one object with a part per colour, and multi-colour 3MF objects open as colour groups.
- **Editing:** drag shapes to slide them on the bed (Alt+drag makes a copy). Move, rotate and scale gizmos (W/E/R). You can also type exact size, position and rotation in mm and degrees. There's also mirror, align, drop-to-bed, snap grid and rotation snap.
- **Print-oriented:** you pick the bed size, and the app warns about objects outside the bed. It shows volume and estimated PLA weight. The **layer preview** slider slices the model at any layer height.
- **Files:** export **3MF with colours** (one object per part, placed for your bed), STL (whole design or selection only) and OBJ. Import **3MF** (parts keep their layout and colours, including Bambu Studio / PrusaSlicer project files), STL and OBJ by button or drag-and-drop. Save and open `.shapeyard.json` design files.
- **Storage:** designs autosave to your account on the server, with thumbnails, so they follow you between devices. If the accounts service isn't running, the app falls back to saving in the browser. *Export → Save design file* keeps a copy anywhere.
- **Image to print** (Modify menu, Export menu or Ctrl+K): pick or drop a picture and it becomes a few flat colours traced into clean outlines, with a live preview. Choose up to 8 colours, remove the background, clean up specks, and simplify or round off the outlines. Click a colour swatch to leave that colour flat. Then set the size, base shape (follows the outline, circle, rounded rectangle or none), border, thicknesses and base colour. Extras are off until you tick them: a **stroke** (a raised outline of its own colour around the picture, like a sticker), a **keyring hole** (top, left or right, any size) and a **magnet pocket** (give the magnet's width and thickness, where it goes from the middle of the picture, and some extra room; open at the back to glue in, or hidden inside with the pause height shown so you can drop it in mid-print). The dialog remembers your settings. **Print face down** puts the colours flat against the bed, flush with the base, mirrored so it reads right when flipped. **Thinnest line** grows outlines thinner than that (0.8 mm by default) so the slicer can print them, and neighbouring colours share exactly the same edge, so there are no gaps between them. It adds a base plus one raised part per colour, ready for multi-colour printing. The picture is processed in the browser and never uploaded. Drawings, logos and cartoons work best.
- **Text fonts:** 24 fonts in the Text shape's *Font* menu: sans, serif, mono, rounded, tall, stencil (good for printing), military, sci-fi, signage, cartoon, handwriting, script and pixel styles.
- **One-click engrave / emboss:** put text (or any shape) on a wall with the Workplane or Place on face, then press **Engrave** (cuts it in by the depth you set, default 1 mm) or **Emboss** (fuses it on) in the inspector or right-click menu. It finds the part underneath, sinks the shape in and merges them; Ungroup to edit again.
- **View cube** (top left): click any face to look from the top, bottom, front, back, left or right; ⌂ goes home.
- **Holes** show only their nearest surface plus outline edges, so parts inside stay readable. A solid that a hole cuts into turns see-through, so you can see the overlap.
- **Click to place** (mouse): pick a shape and it rides on the cursor, standing on any face it passes over (holes sink in flush). Click to drop it, Esc to cancel. On touch screens a tap drops it on the bed.
- **Tab** while typing a size on the handles jumps to the next one (width → depth → height).
- Exact copies stacked in the same spot are merged once when grouping, so a duplicated part that was never moved can't break the cut.
- Undo/redo, copy/paste, hide/lock, and a renameable object list.

## Phones and tablets

- **Phone layout** switches on automatically.
  - **Portrait:** tools sit in a swipeable strip above a bottom nav (Shapes · Edit · Objects · Slice · Search), and panels slide up.
  - **Landscape:** tools run down a left rail, the nav sits on the right, and panels slide in from the side.
- **Touch gestures:**
  - One finger on empty space orbits; one finger on a part drags it.
  - Two fingers pinch to zoom and pan.
  - Tap empty space to deselect, and **long-press** for the right-click menu.
- **On-screen modifier toggles** (in the tool strip) replace keyboard keys:
  - **Multi** = Shift-click
  - **Lock axis** = Shift-drag
  - **Uniform** = Shift on a handle
  - **Centre** = Alt on a handle
  - **No snap** = Ctrl
- **Handles** get bigger touch targets, and the sizes stay visible so you can tap them to type a value.
- **Drawing a box or cylinder:** drag the footprint, then drag up or down to set the height, and lift your finger to finish.
- **Full screen:** the first tap on a phone goes full screen, and there's a full-screen button in the top bar. For permanent full screen, use *Add to Home Screen* or *Install app*. The site ships a web app manifest, but Chrome only offers install over HTTPS or from localhost.

## Shortcuts

| Action | Keys |
| --- | --- |
| Select / selection box / multi-select | Left-click / left-drag on empty space / Shift+Click |
| Slide on workplane / copy-drag | Left-drag a part / Alt+Drag |
| Orbit / pan / zoom | Right-drag / middle-drag / wheel |
| Draw box / draw cylinder | B / C: drag a footprint, move to set height, click |
| Workplane (click a face) / ruler / select | W / R / V |
| Perspective ↔ orthographic | O |
| Nudge (×10 with Shift) | Arrows, PgUp/PgDn |
| Toggle XYZ arrows / arrow mode (move, rotate, scale) | X / G, T, S |
| Align (dots) / mirror / place on face | L / M / P |
| Lock a drag to one direction | Shift while dragging |
| Drag without snapping to other parts | Ctrl while dragging |
| Resize keeping proportions / from centre | Shift / Alt on a handle |
| Front / back / left / right / top / bottom view | 1–6 (Shift = zoom to selection) |
| Command search | Ctrl+K |
| Context menu | Right-click without dragging |
| Group / ungroup | Ctrl+G / Ctrl+Shift+G |
| Toggle hole / drop to bed / fit view | H / D / F |
| Undo / redo / duplicate / select all | Ctrl+Z / Ctrl+Y / Ctrl+D / Ctrl+A |

## Layout

```
app/            static site (index.html, style.css, main.js, geo.js for the shape builders and modifiers,
                param.js parametric parts, keychain.js image to print, lid.js, repair.js mesh repair,
                cookie.js + cookieedit.js Cookie mode, sculpt.js Sculpt mode,
                cadtheme.js SolidCraft's Shapeyard theme)
server/         accounts + design storage API (server.mjs, Dockerfile; Node 22, no npm packages)
Dockerfile      node stage installs pinned three.js, CSG libs and fonts; nginx stage serves them
.env.example    settings you can copy to .env
nginx.conf
docker-compose.yml
```

## Licence

Copyright © 2026 FrogPrints · TikTok [@frog3dprints](https://www.tiktok.com/@frog3dprints)

Shapeyard is **source-available**, not open source. It's licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE):

- **Allowed without asking:** personal use, hobby projects, study, research and testing, and use by charities, schools, public research bodies and government institutions. You may change it and share copies, as long as the licence and its `Required Notice:` line go with them.
- **Needs written permission:** any commercial use, such as running it for a business, selling it, or offering it to others as a hosted design or printing service.

For a commercial licence, message FrogPrints on TikTok: [@frog3dprints](https://www.tiktok.com/@frog3dprints).

Shapeyard uses open-source libraries and fonts under their own licences (MIT, Apache 2.0, SIL Open Font License). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); the full texts are also served by the app at `/licenses/`. The CAD workspace is SolidCraft (MIT OR Apache-2.0), used unmodified; SolidCraft's name, logo and icons belong to SolidCraft under its own brand licence.

## Contributing

Bug reports and ideas are welcome as GitHub issues. Pull requests aren't accepted at the moment, because outside code would need a contributor agreement to fit the licence.
