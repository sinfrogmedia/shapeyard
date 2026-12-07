# Changelog

## Unreleased

### Sculpt (digital clay)

A fourth kind of project: shape a lump of clay with brushes, in the spirit of Nomad Sculpt, then print it.

- **New Sculpt design** (in *Your designs* or Ctrl+K). The address is `/sculpt`, and a link there starts a new Sculpt project.
- **Brushes:**
  - clay, draw, inflate, smooth, flatten, crease, pinch, grab, mask and paint
  - Ctrl digs in, Shift smooths, and masked clay (shown darker) is protected
  - size (in screen pixels) and strength sliders
  - hold F and move the mouse to set the size, Shift+F for the strength (Esc puts it back); `[` and `]` also change the size
  - pen pressure changes the size and strength, each with its own switch
  - letter keys pick brushes (flatten is T, paint B, lasso L); Ctrl+Z / Ctrl+Y undo and redo; Home fits the view
- **Symmetry:** mirror left/right (X), front/back (Y) and top/bottom (Z), and up to 16 radial copies around the middle. Brushes, the lasso and the brush rings all follow it.
- **Add detail where you brush:** the triangles under the brush split as you sculpt, so small brushes get fine detail without a Remesh. *Brush detail* sets how fine. It stays quick on big clay (about 30 ms a move at 450,000 triangles).
- **Paint** for multi-colour prints:
  - seven colours plus the clay colour, all editable and saved in the design; keys 1 to 7 pick one
  - the 3MF export gets a colour per triangle, which Bambu Studio, OrcaSlicer and PrusaSlicer read as painted filaments (colour n = filament n)
  - masked clay isn't painted, so a mask makes clean borders
- **Lasso:** draw round an area to mask it, paint it, cut it away or keep only it. It goes right through the clay; cuts give a closed solid with the cut face flat on the lasso's sides.
- **Pieces:**
  - add a ball, block, cylinder, ring or capsule as a separate piece
  - move, turn and resize it with handles
  - duplicate it, mirror-copy it to the other side, or delete it
  - **Merge pieces** joins overlapping pieces into one solid
  - **Shell from the mask:** a new piece, a skin of a set thickness over the masked clay (armour, clothes, a helmet)
  - the status line counts the pieces, and Export warns if they aren't merged
- **Remesh** rebuilds the clay with even triangles (voxels, then put back on the shape). It keeps the mask and paint and gives a closed solid for printing. The detail can be set.
- **Reduce** takes triangles away where the surface is plain and keeps them where there's detail (quadric edge collapse): a 305,000-triangle ball goes to 92,000 in about a second, staying within 0.01 mm. Masked clay and painted borders are left alone.
- **Make the bottom flat** cuts a set number of millimetres off the bottom, previewed as a red plane, and stands the sculpt on the bed.
- **Hollow it out:** walls of a set thickness, with an optional drain hole straight down from the hollow. The toast says how much material it saves.
- **Check for problems:** overhangs steeper than 45° turn red and walls thinner than a set thickness turn yellow, with a summary.
- **Brush edge:** smooth, round, sharp or flat.
- **Stamps:** scales, skin pores, fabric, rock, rivets, bricks, or your own picture (it tiles; light parts press in the most), with a size slider and a preview. Clay, Draw, Inflate, Flatten, Mask and Paint press the pattern in, and Ctrl presses it the other way. Strokes side by side line up.
- **Look:** clay, red wax, white plaster, jade or chrome, to see the shape better. A **reference picture** can sit over or behind the clay (see-through, size and position adjustable), and is saved in the design.
- **Start from:**
  - a ball, block, cylinder, ring or capsule
  - an imported STL or OBJ
  - one of your Shapes designs: *Sculpt a copy of this design* in Ctrl+K, or *From a Shapes design…* in the Sculpt panel. The design itself isn't changed.
- **Size for printing** scales the sculpt to a height in mm. **Export** saves it as 3MF, STL or OBJ, standing on the bed.
- The sculpt is saved inside the design, compressed: 16-bit positions, delta-coded triangles and gzip, with the mask, paint, colours and reference picture. A 150,000-triangle sculpt is well under 1 MB.

## 1.2.0 (2026-12-01)

Everything since 1.1.0. Shapeyard now makes three kinds of project, adds a parametric CAD mode and a cookie cutter maker, and gains several new tools for the shapes designer.

### Projects have a kind: Shapes, CAD or Cookie

- **New design** asks what you want to make: **Shapes** (build with blocks, as before), **CAD** (parametric CAD) or **Cookie** (cookie cutters and friends). Ctrl+K also has *New Shapes design*, *New CAD design* and *New Cookie design*.
- A project always opens in its own workspace, and the top bar shows its kind. The address follows it: `/`, `/cad` or `/cookie`. A link straight to `/cad` or `/cookie` starts a new project of that kind.
- Older designs take the kind of what they hold.
- In *Your designs*, CAD and Cookie projects get their own thumbnail with a kind tag, and show their part count.

### CAD (SolidCraft)

- A full parametric CAD workspace: [SolidCraft](https://github.com/tangency-labs/solidcraft) by Tangency Labs, embedded unmodified. It has sketches with constraints, extrude, revolve, fillets, shells, patterns, a history timeline and much more.
- The CAD model is saved inside the Shapeyard design. Changes are copied in every couple of seconds, when you switch projects and when the tab is hidden. They come back when you open the design.
- SolidCraft wears Shapeyard's colours (a custom theme made with its own theme feature), and its interface uses the full height under the top bar.
- No new container: the official SolidCraft web build (0.53.0) is downloaded while the Shapeyard image builds and checked against its published SHA-256. None of SolidCraft's files are stored in this repository.

### Cookie (cookie cutter maker)

Turn a picture (drop, paste or upload) or a basic shape into a printable tool:

- **Things to make:** cutter, imprint cutter, stamp, cutter + stamp, sandwich cutter (with a sealing ring and sealer stamp), cake pop mold (with a stick slot and plunger), texture roller, stencil, practice cookie and cake topper.
- **Copies:** one cutter per separate shape in a picture (sets), multi-cutters (copies across and down, joined over the handle) and mirrored left/right pairs.
- **Blade:**
  - height and thickness
  - inside, centred on or outside the outline
  - a sharp cutting edge sloped on the outside (or both sides), with tip width and slope height
  - fondant blades
  - an extra inner blade for double outlines
- **Handle:** height, width and a rounded top edge.
- **Imprints:**
  - line width and depth
  - a plate behind the lines and optional centre bars
  - rounded or pointed line tips (depth curves)
  - lines can come from the picture's dark lines, from where colours meet, or both
- **Stamps:** gap to the cutter wall, plate thickness, raised height and line width, and a separate grip.
- **Text:**
  - text round the handle that follows the outline (it shrinks to go round at most once)
  - a name plate of up to three lines that runs along the outline and stays out of the cookie area
  - 14 fonts
- **Picture editor:** draw imprint lines, add to the outline, erase, and draw straight lines, with brush sizes and undo/redo. A live overlay shows the cutter outline and the imprint lines. Basic shapes can be edited too.
- **Settings:** save your own defaults, and save named settings profiles. Both are kept in the browser.
- **Size:** the size measures the drawing itself, not the picture's empty margin.
- **Solid output:** every part is one watertight solid, made with manifold-3d, so slicers report no open or non-manifold edges.
  - Blade walls and their sloped edges are smooth surfaces built from exact offsets of the outline, not stacked layers.
  - The rounded handle edge is a smooth quarter circle.
- Live 3D preview with each part's size. Settings and the picture are saved in the design.

### Export

- The top bar's **Export** (and Ctrl+K's export commands) exports what the current project makes:
  - Shapes: the design, as before.
  - Cookie: the cutter parts.
  - CAD: the visible solids.
- Formats: **3MF with colours** (one object per part), **STL** and **OBJ**. In CAD and Cookie the menu says what it exports, and the shapes-only entries (selection only, Import, Image to print) are hidden.

### Shapes designer

- **Image to print** (previously *Image to keychain*): turn a picture into a multi-colour print.
  - It picks up to 8 flat colours and traces them into clean, smooth outlines, keeping colours that sit between others.
  - Base shapes, border and thicknesses are adjustable.
  - Optional extras: a stroke, a keyring hole and a magnet pocket (open at the back, or hidden with the pause height shown).
  - Print face down, with thin lines grown so they print and neighbouring colours sharing exact edges.
- **Parametric parts** (Modify → *New parametric part…*): named sizes and formulas (`L/2`, `wall*2`, `max(a, b)`) and an editable list of steps.
  - Steps: box, cylinder, cone, sphere, tube, polygon, screw hole (flat or countersunk), slot and sketch, each adding, cutting or keeping the overlap.
  - Grid copies and mirror copies.
  - Starters: open box, plate and standoff.
  - Change sizes in the inspector. The editor docks beside the model with a live preview.
- **Group, keep colours:** bundle parts without merging them, so each keeps its colour. It exports to 3MF as one object with a part per colour.
- **Make lid** follows any shape, and lids survive grouping.
- New shapes look for a free spot on the bed first.

### Fixes

- **Grouping:**
  - Grouped meshes are repaired so slicers see a watertight part (welded corners, no slivers, no T-junctions).
  - Parts touching flush now group correctly.
  - Holes no longer silently fail to cut.
- **Addresses:** `/cookie/` (with a trailing slash) and deeper addresses no longer load a broken page. Redirects keep your host and port.
- **Cookie:**
  - A picture still loading can no longer end up in another design, and a slow build can't overwrite a newer one.
  - Exporting right after a change waits for the new parts.
  - A cutter + stamp keeps its full gap where the stamp goes in.
- **Parametric parts:** the Escape key cancels and restores, and the dialog no longer overflows.

### Under the hood and credits

- New libraries:
  - [manifold-3d](https://github.com/elalish/manifold) 3.5.5 (Apache-2.0), for watertight cookie parts.
  - SolidCraft 0.53.0 web build (MIT OR Apache-2.0), downloaded at image build time.
- Both are credited in `THIRD_PARTY_NOTICES.md`, and their licence texts are served at `/licenses/`.
- New files: `app/cookie.js`, `app/cookieedit.js`, `app/cadtheme.js`, `app/param.js`, `app/keychain.js`, `app/lid.js` and `app/repair.js`.
- SolidCraft's name, logo and icons belong to SolidCraft and are under its separate brand licence. Shapeyard uses SolidCraft unmodified and credits it in the CAD workspace.

## 1.1.0

Previous release.
