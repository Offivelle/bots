# Third-party assets

Offivelle Bots' code is Apache-2.0. The art below comes from other authors under their own licenses.
Sources are listed in [`assets-src/assets.manifest.json`](assets-src/assets.manifest.json), downloaded by
`pnpm assets:fetch` into `assets-src/cache/` (not committed) with checksums pinned in
[`assets-src/assets.lock.json`](assets-src/assets.lock.json), and turned into the files under
`apps/web/public/assets/` by `pnpm world:build`.

| Asset | Author / source | License | Used for |
|---|---|---|---|
| WoodFloor070, PaintedPlaster017, Concrete048, Carpet016, Tiles143 | [ambientCG](https://ambientcg.com) | CC0 1.0 | floors, walls, ceilings (`world/shell.glb`) |
| canary_wharf HDRI | [Poly Haven](https://polyhaven.com/a/canary_wharf) | CC0 1.0 | sky lighting and window view (`hdri/`) |
| metal_office_desk, modern_arm_chair_01, sofa_02, modern_coffee_table_01, Shelf_01, potted_plant_02, modern_ceiling_lamp_01, standing_picture_frame_01 | [Poly Haven](https://polyhaven.com/models) | CC0 1.0 | CEO Office furniture (`world/furniture.glb`) |
| book_encyclopedia_set_01, potted_plant_01, potted_plant_04, ceramic_vase_01, ceramic_vase_03, marble_bust_01, horse_statue_01, mantel_clock_01, chess_set, wall_clock, hanging_picture_frame_02, hanging_picture_frame_03, fancy_picture_frame_01, throw_pillows_01 (simplified; glass panes removed from frames and clocks) | [Poly Haven](https://polyhaven.com/models) | CC0 1.0 | office decor in every room (`world/furniture.glb`) |
| Avatars Business_Female_01–04, Business_Male_01–07, Female_Adult_01/03/05 and Male_Adult_01/03/05; their animation clips (idle, walk, sit at table, sit on chair, phone, drink — female and male sets); smoothed meshes, tuned materials and rendered portraits | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) © 2020 Microsoft | MIT — [license text](apps/web/public/assets/licenses/Microsoft-Rocketbox-LICENSE.md) | 17 agent looks (`avatars/`) |
| Derived looks Business_Male_04_Strong, Business_Male_06_Founder, Business_Male_01_Statesman, Business_Male_05_Diplomat, Business_Male_06_MarsGuy, Business_Male_01_BigBoss, Business_Male_05_MrCool: Rocketbox avatars reshaped (build, belly) and restyled (clothes, hair and skin colours) by `scripts/blender/derive_avatar.py`, named `<ManifestAvatar>_<Variant>` | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) © 2020 Microsoft, modified | MIT — [license text](apps/web/public/assets/licenses/Microsoft-Rocketbox-LICENSE.md) | extra agent looks (`avatars/`) |

## The texture decoder

The models' textures are stored as KTX2 (made by `scripts/pack-glb.ts` with Khronos'
[KTX-Software](https://github.com/KhronosGroup/KTX-Software), a build-time tool that is not
shipped). To read them the app ships the decoder three.js uses, copied unchanged from
`three/examples/jsm/libs/basis` to `apps/web/public/assets/basis/`:

| File | Author / source | License |
|---|---|---|
| `basis_transcoder.js`, `basis_transcoder.wasm` | [Basis Universal](https://github.com/BinomialLLC/basis_universal) © Binomial LLC | Apache-2.0 |

## Icons and brand logos

| Asset | Author / source | License | Used for |
|---|---|---|---|
| Interface icons | [Lucide](https://lucide.dev) | ISC | every symbol in the app (`apps/web/src/ui/icons.tsx`) |
| Full-color logos | [Gilbarbara's logos](https://github.com/gilbarbara/logos) via `@iconify-json/logos` 1.2.15 | CC0 1.0 | brains, apps and connectors (`apps/web/src/ui/brands.generated.ts`) |
| One-color marks (Stripe, Webflow, Calendly, Wix, iCloud, Tailscale, dark-mode versions) | [Simple Icons](https://simpleicons.org) 16.34.0 | CC0 1.0 | same |
| OpenAI and Codex marks | [LobeHub Icons](https://github.com/lobehub/lobe-icons) (`@lobehub/icons-static-svg` 1.95.1) | MIT | same |
| Ollama (light and dark) | [svgl](https://svgl.app) | MIT | same |
| Composio | [composio.dev](https://composio.dev/logos/composio-black.svg) (the company's own) | — | same |

The brand logos are trademarks of their owners. Offivelle Bots shows them unmodified, only to say which
service an agent, app or connection is — Offivelle Bots is not affiliated with or endorsed by them.
`pnpm tsx scripts/brand-icons.ts` downloads the pinned sources and regenerates the file.

Not allowed in this repository (licenses forbid redistribution): Mixamo, Reallusion / Character Creator,
Avaturn, LimeZu packs.

## Common Thread collection

The thirteen Common Thread characters (built with the procedural kit in
`apps/web/src/world/common-thread/`), the open-stitch emblem, the small procedural knit, rib,
fleece, quilt, denim, twill and stone maps, the rounded Thread Studio furniture and the room decor
(rugs, poufs, chairs, lamps, panels, murals, wayfinding) are original repository-authored assets
under the project's Apache-2.0 license. No reference photograph, logo, external character model or new downloaded
texture is shipped with this collection. Existing office decor and HDR lighting retain the
licenses above. See [the collection brief](docs/design/common-thread.md) for the roster,
animation contract, performance targets and specialist art still needed for production quality.
