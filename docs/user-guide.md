# Furnature user guide

Furnature helps you design furniture you can actually build. You lay out real
boards and plywood in 3D, shape and join them, and Furnature writes the plan:
what to buy, how to cut every part with the tools you own, and how to put it
together.

This guide walks through the app from a blank screen to a printed plan. For a
quick list of keys, press **?** in the app or see
[Keyboard shortcuts](#keyboard-shortcuts) at the end.

**Contents**

1. [The screen](#the-screen)
2. [Start a design](#start-a-design)
3. [Look around](#look-around)
4. [Select parts](#select-parts)
5. [Move and turn parts](#move-and-turn-parts)
6. [Size parts](#size-parts)
7. [Shape a board](#shape-a-board)
8. [Join parts](#join-parts)
9. [Copies, assemblies and the library](#copies-assemblies-and-the-library)
10. [Wood and finish](#wood-and-finish)
11. [Named sizes and formulas](#named-sizes-and-formulas)
12. [The plan](#the-plan)
13. [My tools](#my-tools)
14. [Files, pictures and autosave](#files-pictures-and-autosave)
15. [Typing lengths](#typing-lengths)
16. [Keyboard shortcuts](#keyboard-shortcuts)

---

## The screen

The 3D view fills the window, and everything else floats over it.

- **Top left:** the file menu (☰) and the design's name. An orange dot means
  there are unsaved changes.
- **Top center:** the three screens. **Design** is the 3D workspace, **Plan**
  is the build plan, and **My tools** is the list of tools you own.
- **Top right:** undo and redo. On the Design screen there is also **Render**
  (the sun) and the shortcut list (**?**).
- **Left panel:** four tabs.
  - **Add:** woods, shapes and templates.
  - **Parts:** every part, assembly and joint.
  - **Sizes:** named sizes and formulas.
  - **Library:** pieces you've saved.
- **Right edge:** the tool rail.
  - Move and rotate handles.
  - Tape measure, section view, see-through (X-ray) and part letters.
  - The 3D, top, front and side views, and fit to screen.
  - The snap step: the fraction at the bottom, for example *1/16*.
- **Beside the rail:** the inspector. It shows whatever is selected: its name,
  wood, finish, size, cuts, position and angle.
- **Bottom center:** the smart bar. It offers the next step for what's
  selected: cuts for one part, joints for two, align and group for several.

Point at any button to see its name and its key.

## Start a design

You can start in three ways:

- **Add a board.** In the **Add** tab, pick a wood, then click a shape:
  - **Board**, **wide board**, **strip** or **rail**.
  - **Leg**, **post** or **thick top**.
  - **Panel** or **thin panel** (plywood or MDF).

  The new part appears in the view, selected and ready to size. You don't
  choose lumber sizes here. Furnature works out which boards and sheets to buy
  in the plan, and you can change that there.
- **Start from a template.** Click **Start from a template** at the top of
  the Add tab. There are four:
  - **Cabinet:** a plywood box with a back, shelves and doors.
  - **Bookcase:** shelves set in dados.
  - **Table:** legs and aprons joined with mortise and tenon.
  - **Drawer box:** the bottom sits in a groove.

  Set the sizes, watch the preview, and add it. Every size you set becomes a
  [named size](#named-sizes-and-formulas), so you can change it later and the
  whole piece follows.
- **Open an example.** Look in the file menu (☰) under *Examples*. There is a
  pine bookshelf, a 2x4 bench and an oak side table.

## Look around

| To | Do this |
| --- | --- |
| Orbit | Drag with the left mouse button (in the 3D view) |
| Pan | Drag with the right mouse button |
| Zoom | Scroll |
| See it from the top, front or side | Press **2**, **3** or **4**; **1** goes back to 3D |
| Fit everything in view | Press **F** |

The tool rail has more ways to look:

- **Section view** cuts the model open, left to right, top to bottom or front
  to back. A bar at the top lets you slide the cut through the model, flip
  which side shows, or close it.
- **See-through (X)** makes parts glassy so you can see joints inside.
- **Part letters (L)** label each part with its cut list letter.
- **Tape measure (M)** measures between any two points: click one, then the
  other. Press Esc to stop.
- **Hide (H)** hides the selection, and **Alt+H** shows everything again.
  **Isolate (I)** shows only the selection.

## Select parts

- **Click** a part to select it.
- **Shift+click** adds a part to the selection, or takes it out.
- **Shift+drag** on empty space selects with a box. Dragging left to right
  picks parts entirely inside the box. Dragging right to left also picks parts
  the box touches.
- **Ctrl/⌘+A** selects everything. **Esc** clears the selection.
- Clicking a part that belongs to an assembly picks the whole assembly.
  **Double-click** to go inside and pick single parts. Click outside or press
  Esc to close it again.

## Move and turn parts

### Move

With a part selected and the move handles on (**W**), you'll see three arrows
and three small squares:

- **Drag an arrow** to move along that direction.
- **Drag a square** to slide in that plane.
- **Type a number while dragging** an arrow to move an exact distance, then
  press Enter.

Moving snaps to other parts as you go: to faces, edges and corners, and to
angled cuts. A board slid toward a mitered or tapered part stops against the
cut face, not inside it. The label says what it snapped to. Moving also snaps
to the grid step shown at the bottom of the tool rail.

Hold **Alt** (Option on a Mac) while dragging to move freely without snapping.

You can also nudge the selection with the **arrow keys**:

- Each press moves one snap step. Hold **Shift** to move 1" instead.
- **Alt+↑/↓** or **Page Up/Down** move up and down.

Or type an exact position under **Position** in the inspector. The X, Y and Z
dots there match the colors of the arrows.

### Turn

- **Q** switches to the rotate rings, and **W** switches back to the arrows.
  You can also hold **E** to show the rings only while it's down. Let go and
  the arrows come back.
- Drag a ring to turn the part. It snaps to the angle step (15° unless you
  change it). Hold Alt to turn freely.
- **R** turns the part 90° flat on the floor. **Shift+R** tips it over, and
  **T** stands it up.
- In the inspector, **Turn**, **Tilt** and **Lean** take exact angles. Once a
  part is at an odd angle, **Square it up** puts it back.
- **Mirror** is in the smart bar. For one part, it flips which side its cuts
  are on. For several parts, it mirrors the whole group.

### Attach face to face

Press **A**, or use **Attach** in the smart bar. Click the face on your part
that should touch, then click the face it should sit against. Angled cuts
count. The part turns and moves so the two faces meet flat.

### Undo

**Ctrl/⌘+Z** undoes and **Shift+Ctrl/⌘+Z** redoes. **Esc** in the middle of a
drag cancels it and puts the part back.

## Size parts

- **Push and pull:** drag the round dot on an end to change the length, or the
  dot on an edge to change the width. Like moving, it snaps to other parts and
  to the grid.
- **Type a size:** click a dot and type the size. You can also start typing a
  number mid-drag.
- **In the inspector:** type the **Length** and **Width**, and pick the
  **Thickness** from what's sold in that wood.

Only the end you pull moves. Everything else stays where it is: a dado stays
lined up with its shelf, and a taper that runs to that end keeps running to it.

## Shape a board

### Drag a corner

When one part is selected, small squares sit on the corners of whichever long
face you're looking at most. Drag one to reshape the board:

- **Along its side**, the end swings to an angle. That's a miter when you're
  looking at the wide face, or a bevel when you're looking at an edge. The
  end's other corner stays put.
- **Across the board**, the side tapers, like a table leg.
- **Diagonally**, you get both.
- **Past the end**, the board gets longer.

While you drag, the two lines that met at the corner show as dashed guides. The
one you're keeping to lights up orange and stays exactly as it was, so a clean
miter or a clean taper is easy.

- Hold **Shift** to snap to common angles. Ends snap to 5°, 10°, 15°, 22.5°,
  30°, 45°, 60° or 75°. Tapers snap to 1°–5°, 7.5°, 10°, 15°, 22.5°, 30° or
  45°.
- Without Shift, the corner moves in grid steps.
- **Click a corner**, or start typing mid-drag, to type the end's angle. That
  corner is cut back to the angle you type.
- Ends can't go past 75°, and a board always keeps at least 1/4" of wood.

To bevel an end or taper the thickness, turn the view until you're looking
at the board's edge. The corner squares move to the edge.

### Add a cut

Click **Add a cut** in the smart bar. To place the cut on a particular face,
first click the selected part again on that face; the button then says which
face. These cuts are available:

| Cut | What it's for |
| --- | --- |
| Angled end (miter / bevel) | Frames, braces, splayed legs |
| Taper | A straight angled cut along the length, like a tapered leg |
| Notch | A rectangle out of an edge or end, to fit around a leg or post |
| Dado | A channel across the grain for a shelf |
| Groove | A channel along the grain for a panel or drawer bottom |
| Rabbet | A step along an edge or end, for a back panel or a corner joint |
| Mortise / pocket | A rectangular hole for a tenon, or a recess |
| Hole | A drilled hole, through or partway |
| Row of holes | Shelf-pin holes or a dowel row |
| Chamfer, round-over or cove | Ease, round or hollow an edge |
| Curved cut | An arch in an edge or end, like under an apron |
| Sketch a shape | Any outline you draw, cut through or sunk in |

Each cut gets a card in the inspector with its sizes. Open a card to edit it.
The wood it removes glows orange in the view.

### Sketch a shape

Click **Sketch** in the smart bar, or pick *Sketch a shape* from the cut menu.
A drawing of the face opens:

- Click to add points, and drag points to move them.
- Double-click a point to round it into a smooth curve.
- Type exact positions in the side panel.
- Presets start you off with a rectangle, circle, arch or corner.
- Choose whether the shape cuts through the part or sinks in to a depth.

## Join parts

Select two parts that touch. The smart bar offers the joints that fit how they
meet. The best one is highlighted.

| Joint | What happens |
| --- | --- |
| Housed | The bigger part gets a dado, rabbet, notch or mortise cut to fit the other |
| Half-lap | Each part is cut halfway so they lock together flush |
| Miter | Both ends are cut at an angle so the corner shows no end grain |
| Mortise & tenon | A tenon on one part's end fits a mortise in the other; the tenon is added to the part's cut length |
| Screws | Screws through the thinner part |
| Pocket screws | Angled screws from hidden pockets |
| Dowels | Glued dowels, nothing shows |
| Glue | Glue only |

Joint cuts are made for you and follow the parts when they move. Click a joint
in the **Parts** tab, or select it in the smart bar, to change its screws,
count, glue, tenon size, or whether it cuts the parts at all. The joint's own
bar has a button to delete it.

If two parts don't touch, the smart bar says so. Move them together first.

## Copies, assemblies and the library

- **Duplicate:** press **Ctrl/⌘+D**. Copy and paste work too.
- **Row of copies:** a smart bar button. Space the copies by the **gap**
  between them, **on center**, or **fill a distance**. A preview shows the
  row before you add it.
- **Align:** a smart bar button for two or more parts. It lines up left
  sides, right sides, centers, bottoms, tops, backs or fronts, or spaces the
  parts evenly.
- **Assemblies:** select parts and press **Ctrl/⌘+G** to make an assembly,
  like a carcass, a drawer or a door. **Shift+Ctrl/⌘+G** ungroups.
  - It moves and copies as one piece.
  - Double-click it to edit the parts inside.
  - The **Parts** tab shows it as a folder.
- **Library:** select something you build often and save it from the
  **Library** tab, or with the smart bar's library button for an assembly.
  To drop it into any design, click it in the Library tab.

## Wood and finish

- **Wood:** pick from about 55 species in the inspector, or in the Add tab
  before you add a part. They range from pine and poplar to oaks, walnut,
  cherry, maple and imports, plus plywoods and MDF. Each shows its color,
  grain, hardness and where to buy it. The view shows the color of freshly
  planed wood.
- **Finish:** pick clear oil, polyurethane, a stain or a paint for each part.
  The view shows it, and the plan adds quantities and steps.
- **Render** (the sun, top right) switches to studio lighting with soft
  shadows. **Save picture** saves a PNG of the view.

## Named sizes and formulas

The **Sizes** tab holds named sizes like *Width*, *Height* or *t* (thickness).
Templates fill it for you, and you can add your own.

In any length field, type a formula instead of a number, for example
`Height - 2*t` or `Width/2 - 1/8`. The field turns blue and keeps following
the formula. Change *Height* in the Sizes tab and every part that uses it
resizes. Typing a plain number unlinks the field. Arithmetic works anywhere,
for example `24 - 3/4`.

## The plan

Click **Plan** at the top. The plan is rebuilt from your design every time, so
it's always current. It has these sections:

- **Check these first:** anything that won't work as designed, like a cut
  too deep for your saw.
- **Shopping list:**
  - Boards by the lengths stores sell, and plywood sheets.
  - Screws and dowels by the box.
  - Glue, finish and sandpaper.
- **Cut list:** one line per part, with a letter (A, B, C…) that matches the
  part letters in the view.
  - Each line has every cut and how to make it with your tools, including
    workarounds when you don't own the ideal tool.
  - **Cut from** picks the lumber for that line. For example, rip a 1x6
    instead of buying a 1x4.
- **How to cut your boards and sheets:** diagrams for laying parts out on each
  board and sheet. Sheets are ripped into strips first, then crosscut, so a
  circular saw can make every cut.
- **Shop drawings** for every part with cuts. Each has top, front and end
  views with hidden lines, sizes, marks measured from End 1, and numbered
  notes. Turn them off with the **Shop drawings** checkbox.
- **Assembly:** the steps from the bottom up, with identical joints grouped.
- **Finishing:** the steps for the finishes you picked.
- **Tools you'll use** and **tools that would help.** For example: "a
  doweling jig would make 8 steps easier".

**Print or save as PDF** prints the plan. Choose *Save as PDF* in the print
dialog to get a PDF. **Export cut list (CSV)** saves the cut list for a
spreadsheet.

## My tools

Click **My tools** at the top. Check the tools you own. The plan only uses
checked tools. Each tool has limits, like how deep a saw cuts, how far it
bevels, how accurate it is and how fast. Those limits decide how each cut is
made. Entries marked *check* are typical values, so change them to match your
tools. You can add a tool of your own at the bottom.

## Files, pictures and autosave

The file menu (☰, top left) has:

- **New design.**
- **Open** and **Save** (`.furn` files), and **Save as**.
- **New from a template.**
- **Save a picture of the view.**
- The examples.

The design's name is at the top left; click it to rename.

Furnature keeps a copy of your work in the background. If the app closes
before you save, it offers to restore that copy the next time you open it.

## Typing lengths

Lengths are in inches and feet, and Furnature keeps them exact to 1/64". Any
of these work:

`23-5/8`  `23 5/8`  `23-5/8"`  `5/8`  `23.625`  `2'`  `2' 3-1/2"`  `2ft 3in`

Arithmetic and [named sizes](#named-sizes-and-formulas) work too:
`24 - 3/4`, `Height - 2*t`.

## Keyboard shortcuts

Press **?** in the app to see these at any time. On a Mac, Ctrl means ⌘ and
Alt means Option.

| Key | What it does |
| --- | --- |
| Click | Select a part; click it again on a face to start cuts there |
| Shift+click | Add or remove a part from the selection |
| Shift+drag | Box select (left to right: inside only; right to left: touching) |
| Double-click | Open an assembly to edit the parts inside it |
| W or G | Move arrows and push/pull dots |
| Q | Rotate rings (toggle) |
| Hold E | Rotate rings while held |
| A | Attach face to face |
| R / Shift+R / T | Turn 90°, tip 90°, stand up |
| Shift while dragging a corner | Snap to common angles |
| Alt while dragging | Move, resize or turn without snapping |
| A number while dragging | Type the exact distance, size or angle |
| Arrow keys | Nudge by the snap step (Shift: 1") |
| Alt+↑/↓, Page Up/Down | Nudge up and down |
| Ctrl+D | Duplicate |
| Ctrl+C / Ctrl+V | Copy / paste |
| Ctrl+G / Shift+Ctrl+G | Make an assembly / ungroup |
| Delete | Delete the selection |
| H / Alt+H | Hide the selection / show everything |
| I | Show only the selection |
| X | See through parts |
| M | Tape measure |
| L | Part letters |
| 1 2 3 4 | 3D, top, front and side views |
| F | Fit the design in view |
| Esc | Cancel a drag, close a tool or dialog, leave an assembly, clear the selection |
| Ctrl+Z / Shift+Ctrl+Z | Undo / redo |
| Ctrl+S / Ctrl+O / Ctrl+P | Save / open / print the plan |
| ? | Show the shortcuts |
