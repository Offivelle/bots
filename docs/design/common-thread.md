# Common Thread — collection 01

Common Thread is an original company-world collection built around soft utility clothing, expressive faces and crafted interiors. It ships as **interactive procedural art**: thirteen characters, one per department, built from a shared character kit, and walls-only and complete themes for all nine original rooms. It also includes ownership, preview, persistence and switching. The realistic world remains the initial default, and every realistic look stays available. These are not sculpted, weight-painted production assets; the handoff below covers what specialists still need to add.

Open **Settings → World → Browse collections**, or **Browse collections** in an agent's look picker.
- Preview everything without acquiring it.
- Get the free set, then equip a character on any agent or a theme on any room.
- **Dress everyone** gives each agent their team's character and each room its complete theme in one atomic event. **All realistic** undoes it.

Changes are saved in the company event log, synchronized to connected clients, and included in replay and backups.

## Reference study

All 19 supplied files, `refrence/IMG_5088.JPG` through `IMG_5106.JPG`, were viewed together before choosing the direction. The files are references, not runtime assets, and their logos, graphics, characters and silhouettes have not been copied into the application.

| Reference files | Observed contribution | Collection interpretation |
| --- | --- | --- |
| 5088 | Tall narrow head, huge violet fleece coat, orange accent, patterned trousers | Strong volume contrast; one tactile statement garment and one contrasting panel |
| 5089–5091 | Expressive human faces, oversize glasses, knit ensembles, coordinated pairs | Shared eye treatment and accessory construction across personalities |
| 5092–5093 | Sculptural hair, roomy patterned trousers, understated paired utility looks | Hair as silhouette; negative space between legs; coordinated accessories |
| 5094–5095 | Elegant sleeves and wide legs; warm, expressive close-up face | Controlled shape hierarchy and readable eyes at conversational distance |
| 5096–5098 | Compact figures, strong brows, large glasses, layered cozy clothing | Compact body family with expressive faces; woven cuffs and oversized footwear |
| 5099–5101 | Animal and unusual creature anatomy with contemporary cargo outfits | Species changes the head and proportions; clothing construction stays consistent |
| 5102–5103 | Rounded masked figure, graphic canvas clothing; aged, heavily layered coat | Original mask language and art panels; age, repair stitching and patina |
| 5104–5106 | Elegant long feline; silver technical fashion; thin-legged bird in voluminous orange jacket | Tall body family, controlled metal accents, expressive volume contrast |

The images provide material and proportion references. They do not establish a complete garment pattern, topology, rig, texture set or animation library. The procedural collection makes it assessable inside the actual simulation; the production work below closes those gaps.

## Shared design rules

- **Proportions:** three body families: compact (about 3.8 heads), standard (4.4 heads) and tall (5.2 heads). Fit the same 1.2 m doors and navigation routes; aim for 1.65–1.95 m standing height and under 0.95 m clothed width. Species extras must fold or sit above clearance zones. Never globally scale a model to fix a seated pose.
- **Faces:** large off-white eyes with dark limbal rims, asymmetrical brows, a soft wedge nose and a small offset smile. Humans and creatures share the same eye highlight, expression timing and warm facial shading. Species retain their own muzzle and ear anatomy. Masks reinterpret the eyes as two offset ceramic inlays.
- **Clothing:** dropped shoulder, balloon sleeve, deliberate rib cuff, generous cargo leg, thick segmented sole. One asymmetric panel per hero garment. Pockets, zips and seams follow garment construction rather than arbitrary surface decoration.
- **Palette:** about 60% muted base, 25% oat or ink, 10% warm accent, 5% brass or another restrained highlight. Common anchors are sage `#91a38a`, clay `#c96642`, ink `#303c40`, oat `#eee2ca` and aged brass. Other characters vary the main hue while keeping two anchors.
- **Signature:** the *open stitch* — a broken loop crossed by three offset stitches. It appears as a small embroidered badge, an ear repair, a zipper pull or a large office artwork. Free brush marks follow the broken-loop rhythm; use original art, no borrowed graffiti or brand marks.
- **Material hierarchy:** matte knit and fleece, crisp twill, softer skin or short fur, satin leather/rubber, glossy glasses and a small amount of brass. Reserve physical transmission for a future hero fashion character; avoid layering expensive transparent materials across every character.
- **Personality:** restrained breathing, slight head tilt, asymmetrical stance, eyes that look engaged. Relaxed rather than rigid. Wave and hand gestures must clear sleeves and glasses.

## Roster

All thirteen are implemented and equipable. Each is designed for one of the actual department IDs in `world/catalog.json`. That is a suggestion for **Dress everyone** and the “by team” default; any character can be equipped on any agent. Characters never rename departments or change an agent's personality, skills or work.

| Name | Form, silhouette and personality | Colors, outfit and accessories | Department |
| --- | --- | --- | --- |
| **Purl** | Original round-eared studio creature; compact; thoughtful coordinator | Sage hoodie with clay asymmetric panel, ink cargos, oat/clay sneakers, dark square glasses, brass zip, repaired ear | Executive (`executive`) |
| **Iona** | Human, tall, narrow face and sculptural curled bun; patient listener | Saffron cardigan with sage cuff lining, oat wide trousers, oval glasses, brass hoops, woven notebook satchel | HR & People (`hr`) |
| **Ledger** | Otter-like, compact, low broad head, whiskers and a thick tail; precise, dry humor | Ink quilted vest over moss rib knit, oat pleated trousers, brass round rims, narrow document pouch | Finance (`finance`) |
| **Sable** | Mature human, standard, long silver side-part and angular jaw; calm, discerning | Aubergine wrap coat with oat fleece collar and clay repair stitches, charcoal denim, low brass spectacles, boots, document case | Legal (`legal`) |
| **Rivet** | Rock creature, compact, square soft face, heavy brow, quartz cluster; practical maker | Washed blue oversized hoodie with clay sleeve patch, ink tool cargos, protective goggles, hardware sling and wrench | Engineering (`engineering`) |
| **Pivot** | Human, standard, angular bob, long arms, generous trousers; curious editor | Sage technical vest with silver hardware over an oat tee, wide ink denim, translucent-look soles, tablet folio | Product (`product`) |
| **Vellum** | Masked figure, standard, two folded fabric fins, pear-shaped puffer; quietly playful | Ceramic mask with two offset inlay eyes, oat puffer, wide utility trousers with clay/blue brush loops, art pouch with brushes | Design (`design`) |
| **Mica** | Human, compact, big head, cropped curls, narrow ankles; energetic storyteller | Vermilion knit, wrapped oat scarf with embroidered tail, cream fleece culottes, ink square glasses, clay runners | Marketing (`marketing`) |
| **Fenn** | Hound, standard, long muzzle, one ear folded over, wagging tail; welcoming | Muted citron hoodie, olive utility cargos, oat sneakers, clay collar with brass tag, messenger bag | Sales & Support (`sales`) |
| **Tack** | Russet bird, standard, three swept head feathers, slim amber legs, bobbing walk; brisk | Rust corded puffer with cream hood, ink cargo shorts, sculpted oat soles, sage round glasses, phone lanyard | Operations (`operations`) |
| **Orin** | Older human, standard, broad nose, short white beard; attentive archivist | Faded wine coat with ink layer and shearling trim, knit cap, denim, reading glasses, boots, notebook belt | Research (`research`) |
| **Lilt** | Civet, tall, rounded ears, mask markings, long ringed tail; observant, measured | Dusty mauve fur, oat rib turtleneck, long charcoal trousers, narrow glasses, brass pendant | Data (`data`) |
| **Patch** | Folded-ear creature, compact, broad brow; skeptical problem solver | Charcoal oversize sweatshirt, sage cargos, reinforced oat toes, dark wrap glasses, utility backpack with brass buckles | IT & Security (`it`) |

A department added later uses Purl until it has its own character. Meeting, Break, Lobby and Lab are destinations, not identities: characters reach them through the existing director.

## Office scopes

Every original room has one **walls-only** item and one **complete** item from its family. An item can only be equipped in the rooms it was measured for; the daemon rejects anything else.

| Family | Rooms | Walls only | Complete |
| --- | --- | --- | --- |
| Studio | CEO Office | **Sage Wash**: sage walls, original thread artwork | **Thread Studio**: also cork floor, rounded desk and chair, oat sofa, clay/sage cushions, clay table, woven rug, warm light (replaces the CEO's desk, chair, sofa and table) |
| Felt | Engineering, Lab | **Felt Wash**: blue-gray felt walls, darker felt panel | **Felt Workshop**: also birch floor, stitched rugs, blue felt seat covers, clay desk lamps, hanging felt baffles, poufs, stitched pinboard (Lab) |
| Moss | Research | **Moss Wash**: moss wool walls | **Moss Library**: also walnut floor, wine seat covers, brass banker's lamps, two wine reading chairs, side table and floor lamp, woven rug |
| Loop | Marketing | **Oat Loop**: oat walls, clay panel | **Loop Studio**: also pale ash floor, vermilion seat covers, loop rug, an original loop mural, poufs |
| Citron | Sales | **Citron Wash**: citron walls | **Citron Lounge**: also warm oak floor, olive seat covers, rug, two rounded welcome chairs on a round rug, brass floor lamp |
| Commons | Meeting, Break, Lobby | **Oat Wayfinding**: oat walls with sage/clay wayfinding stripes | **Thread Commons**: also cork floor, sage seat covers, rugs, sofa cushions, poufs (Break), pendant lamps (Meeting) |

**What every scope keeps:**
- Room IDs, doors, coordinates, desk slots, seats and camera anchors.
- Screen activity and room functions.

Seat covers re-tint the existing instanced chairs, so every seat stays exactly where it was.

**Decor placement:**
- Each piece was placed against the floor plan, clear of desks, seats, props, doorways, exterior windows (0.6–2.95 m) and walking routes.
- Wall art, lamps and anything above the 1.2 m cut hide in the cutaway overview.
- Ceiling-hung pieces (baffles, pendants) appear only inside rooms.

**Realistic** restores the original materials and furniture. Rooms added later (annexes) keep their current rendering.

**Defaults:**
- The office default can be one item (applied where it fits) or the collection itself (every original room gets its complete theme).
- The character default can be one skin or the collection: each agent without its own choice wears its team's character.

## Architecture and animation

The existing app uses React 19, React Three Fiber, Three.js, Drei, Zustand, GLB assets, HDR environment lighting, daylight, shadows, AO and bloom. Its realistic Rocketbox people use cloned skeletons and crossfaded `idle`, `walk`, `sit_desk`, `sit_chair`, `phone` and `drink` clips. Movement, heading, destination and activity come from `Agents.tsx`, `director.ts` and the floor plan.

**The character kit** (`apps/web/src/world/common-thread/kit.ts`):
- **Pieces on joints.** A character is authored as rounded pieces hung on named joints:
  - `hips` → `legL/R` → `shinL/R`
  - `torso` → `armL/R` → `foreL/R`, with `phone` and `cup` in the hands
  - `head` → `eyes`
  - optional `tail`/`tailTip` and `earL/R`
- **Shared construction.** Garment helpers (tops, vests, sleeves, trousers, shoes), face helpers (eyes with limbal rims, asymmetrical brows, offset smile) and glasses shapes keep construction consistent across species.
- **Bake.** Every piece is merged into **one skinned mesh per surface family**: knit, rib, fleece, quilt, twill, denim, skin, fur, feather, stone, satin, gloss, metal, ceramic. Each vertex carries its color and is weighted fully to its joint.
  - A character costs 7–9 draw calls; the pilot's per-joint merge cost 51.
  - Copies share geometry and materials through `SkeletonUtils.clone`.
- **Body families.** Three families fit the same doors, 0.46 m seats and 0.75 m desks:
  - compact: hip 0.72 m
  - standard: hip 0.82 m
  - tall: hip 0.92 m

**The animator** (`ThreadBody.tsx`) drives every character from the same movement reference as the realistic people:
- **Sitting** lowers the pelvis to the shared seat height and bends thighs and knees by an angle computed from that body's leg lengths. Compact characters' feet dangle a little, by design.
- **Walking and typing.** Walk cadence follows leg length; typing alternates the forearms.
- **Wave, phone and coffee** blend in, and props appear by scaling their joint.
- **Small life:** eyes blink, the torso breathes, the head tilts, tails sway and swing aside on chairs, ears twitch, and birds bob their head while walking.
- **Clip mapping.** All seven preview actions work. In the world the realistic clips map one-to-one, and a selected character greets with a wave.

**Limits.** Clothing is rigid articulated parts with overlaps hidden inside garment volumes, **not a skinned organic rig**. That is enough to exercise every action and switch, but it is visibly less natural than a sculpted, weight-painted asset. A future production rig should retarget the same semantic actions rather than stretch the realistic skeleton to nonhuman proportions.

For production, provide:

1. A rest pose and humanoid joint mapping per body family: root at ground, +Y up, +Z forward, metres. Record standing height, capsule radius, seat/pelvis height, hand contact offsets and eye height in per-skin metadata.
2. In-place looping idle/walk/type/sit/phone/drink clips plus a nonlooping wave, with contact markers and actual walk distance per second.
   - Bake foot locking, seated pelvis offsets and elbow/hand corrections for the 0.46 m seat and the 0.75–0.79 m worktop family.
3. Corrective shapes at shoulder, elbow, hip and knee.
   - Seated garment collision and pose-specific puffer compression.
   - Ear and tail secondary motion that stays out of door frames, monitors and neighboring actors.
   - Validate fingers on keyboards and mugs, not only on a standing turntable.
4. Same location and interaction state before and after any skin change. Never re-create the agent, task, department or room to change a visual.

## Ownership, permissions and commerce

`packages/protocol/src/appearance.ts` is the shared catalog and command schema. Appearance state holds:
- acquired IDs;
- explicit room choices;
- separate character and office defaults;
- the realistic look each agent wore before a collection skin.

**How ownership works:**
- **The collection grants its contents.** Owning the collection owns everything it includes, including items added to it later, so the original pilot purchase now covers the full roster.
- **Validated in the daemon.** Acquisition and equip commands are checked there. Acquisition is idempotent, and collection and company-wide equips are single atomic world events.
- **Legacy routes too.** Hire and edit routes also enforce skin entitlements and reject unknown `CommonThread_*` IDs.
- **Nothing trusted from the browser.** No browser-supplied price, payment flag, ownership array or arbitrary appearance-state replacement is accepted.

**Switching back is lossless.** Equipping a collection skin remembers the realistic person the agent wore. Choosing **Realistic**, or **All realistic**, restores that exact person, not a random one.

**Permissions.** The access table requires **admin or owner** for the mutation route. Viewer, member and manager roles cannot change shared appearances. Wardrobe and room themes are company inventory; a personal player avatar would need a user-to-avatar relation and user-scoped entitlements first.

**Commerce.** There is no charge for any item, and existing Stripe/PayPal connectors are agent tools, not a customization billing backend. The acquisition path rejects nonzero-priced items until verified checkout exists; it never simulates a successful purchase.

Before listing paid items, implement a payment-provider checkout adapter with:
- server-side SKU and price lookup;
- signed, replay-safe webhooks;
- transaction and provider identifiers;
- idempotent grant storage;
- refunds and revocations;
- owner-only purchase permissions.

Grant items only from verified settlement, never from a checkout redirect.

## Art and performance handoff

**What ships.** All geometry, procedural surface maps (128×128 repeats with mipmaps), the emblem and the decor are authored in the repository. No external models or downloaded textures are added. Existing Microsoft Rocketbox, ambientCG and Poly Haven assets keep the licenses documented in `ASSETS.md`.

**Measured per character** (bind pose, from `characters.test.ts`):
- 22–35k triangles and 7–9 draw calls, hand props included;
- 1.62–1.96 m tall and at most 0.95 m wide.

**Room decor** is merged per room and visibility layer, so a themed room adds a handful of draw calls. No extra real-time lights are added; lamps glow through an emissive material and the existing bloom.

**Whole office** (13 agents, every room themed, cutaway overview, averaged per frame across all passes including shadows and effects):

| | Draw calls | Triangles |
| --- | --- | --- |
| Realistic | 468 | 1.33M |
| Common Thread | 657 | 0.96M |

Measure the occupied office on target devices before changing the default for low-end phones.

**Production targets:**
- at most 30k triangles for the closest LOD, 12k at room distance and 3k for the overview;
- 4–6 material draws per character and one atlas family;
- 1K textures on mobile and 2K for hero views.

Specialist work still needed to approach the reference quality:

- **Sculpt and garments.** Original character sculpts and garment pattern/retopology: expressive face and hair shapes, believable folds, seam depth, sole construction and species anatomy.
- **Textures.** UVs and licensed or original PBR fabric, skin, short-fur and feather textures. The procedural maps are placeholders for production bakes. Commercial texture licenses must explicitly allow redistribution in the app.
- **Rigging.** Weight painting, blend shapes, action retargeting and corrective contact animation for all body families; optional eye tracking and facial expressions.
- **Furniture.** Authored silhouettes, high-quality cork, plaster and upholstery bakes, and palette variants per room. Keep each room's interaction anchors and clearances.
- **Export.** GLB export with named action clips, mesh/texture compression and LOD assets, integrated into the existing build pipeline. No named external purchase is required or implied by this brief.

## Verification

- **Daemon tests.** `pnpm exec vitest run apps/daemon/src/appearance.test.ts apps/daemon/src/server.test.ts` covers:
  - entitlement rejection, legacy-route bypasses and unknown skins;
  - room themes refused in rooms they weren't made for;
  - one character per department and both scopes for every original room;
  - collection ownership granting later additions;
  - atomic collection and company-wide equips, and lossless return to each agent's own realistic look;
  - collection defaults, idempotent acquisition, persistent reload and event replay;
  - unchanged company and department state.
- **Character build test.** `pnpm exec vitest run apps/web/src/world/common-thread` builds every character and checks its joints, height, width, floor contact, draw calls and triangles.
- **Visual review.** `pnpm exec tsx scripts/check-collections.ts` runs an isolated daemon and Vite server with a temporary company: the CEO plus one hire per department. In Chrome it:
  - captures every character standing and typing, and Purl's seven actions;
  - previews every room complete and walls-only, and checks the CEO room's floor and wall restoration;
  - dresses the whole company and reloads;
  - photographs real rooms and the overview, and measures the per-frame cost against realistic;
  - exercises movement, undoes everything back to each person's own look, and checks mobile overflow.

  It never uses the owner's tokens or touches the live company. Captures go to `docs/shots/common-thread/`, with `roster.png` as a contact sheet.
