// VTTs take a map as an image with a grid laid over it; this draws the image
// on their own hex grid and writes the files that set the grid up where a
// VTT imports one. The Universal VTT format only has square grids.
import type { CellJSON } from "./hexmap";
import { BIOME_LABELS, Orientation } from "./hexmap";
import { downloadBlob, renderMapPNG } from "./export";
import { axialToOffset, mapClipBounds } from "./layout";
import type { RiverJSON } from "./rivers";

const SQRT3 = Math.sqrt(3);

/** Foundry's default grid size, and its minimum (CONST.GRID_MIN_SIZE). */
const MAX_GRID_SIZE = 100;
const MIN_GRID_SIZE = 20;

const MAX_IMAGE_SIDE = 8192;

/** FG draws a hex from integer halves of the grid size (imagecontrol docs),
 * so only some sizes step like a true hexagon: 52 is the only even one up to
 * 100 off by less than 0.1 px a row; Foundry's 100 is off by 2.6. */
export const FGU_GRID_SIZE = 52;

/** Without it in _stats, Foundry takes the scene for one made before V10 and
 * shrinks its "legacy" hex grid by sqrt(3) / 2 (foundryvtt issue 10132). */
const FOUNDRY_CORE_VERSION = "13.351";

/** Foundry's least padding: room for the offset (buildFoundryScene). */
const FOUNDRY_PADDING = 0.05;

const HEXODDR = 2, HEXEVENR = 3, HEXODDQ = 4, HEXEVENQ = 5;

export interface VttLayout {
  /** Whole pixels: Foundry requires an integer grid.size. */
  gridSize: number;
  width: number;
  height: number;
  gridType: number;
  minCol: number;
  minRow: number;
}

function extent(cells: CellJSON[], orientation: Orientation, gridSize: number) {
  const { minX, minY, maxX, maxY } = mapClipBounds(cells, orientation, gridSize / SQRT3)!;
  return { width: maxX - minX, height: maxY - minY };
}

/** The largest whole grid size up to 100 px that keeps the image within
 * MAX_IMAGE_SIDE, and the Foundry type whose shifted lines are the backend's
 * odd ones. */
export function vttLayout(cells: CellJSON[], orientation: Orientation, gridSize?: number): VttLayout {
  if (cells.length === 0) throw new Error("O mapa está vazio.");
  if (gridSize === undefined) {
    const unit = extent(cells, orientation, 1);
    gridSize = Math.max(MIN_GRID_SIZE, Math.min(MAX_GRID_SIZE, Math.floor(MAX_IMAGE_SIDE / Math.max(unit.width, unit.height))));
  }
  const { width, height } = extent(cells, orientation, gridSize);

  let minCol = Infinity, minRow = Infinity;
  for (const c of cells) {
    const { col, row } = axialToOffset(c, orientation);
    minCol = Math.min(minCol, col);
    minRow = Math.min(minRow, row);
  }
  const pointy = orientation === Orientation.PointyTop;
  const firstShifted = ((pointy ? minRow : minCol) & 1) === 1;
  const gridType = pointy ? (firstShifted ? HEXEVENR : HEXODDR) : (firstShifted ? HEXEVENQ : HEXODDQ);
  return { gridSize, width: Math.ceil(width), height: Math.ceil(height), gridType, minCol, minRow };
}

export function vttImageOptions(cells: CellJSON[], orientation: Orientation, gridSize: number, rivers?: RiverJSON[]) {
  return { cells, orientation, hexSize: gridSize / SQRT3, rivers, pixelRatio: 1 };
}

interface FoundrySceneOptions {
  cells: CellJSON[];
  orientation: Orientation;
  layout: VttLayout;
  kmPerHex: number;
  name?: string;
}

/**
 * The background carries no image: in Foundry that is a path on the server,
 * so the user uploads the image and picks it (VttImportDialog.tsx).
 *
 * Foundry's grid starts on the first hexagons' centres on the shifting axis
 * and on their tips on the other, where the map rectangle has cut them off.
 * The background offset moves the scene by that tip; the author found the
 * same -29 px by hand in Foundry 13. Without the least padding the moved
 * scene's far strip is cut off.
 */
export function buildFoundryScene({ cells, orientation, layout, kmPerHex, name = "Mapa hexagonal" }: FoundrySceneOptions) {
  const pointy = orientation === Orientation.PointyTop;
  const tip = -Math.round(layout.gridSize / (2 * SQRT3));
  // As Foundry's calculateDimensions counts them, in its float order.
  const across = (2 * layout.gridSize) / SQRT3;
  const stride = { x: pointy ? layout.gridSize : 0.75 * across, y: pointy ? 0.75 * across : layout.gridSize };
  const padCols = Math.ceil(FOUNDRY_PADDING * layout.width * (1 / stride.x));
  const padRows = Math.ceil(FOUNDRY_PADDING * layout.height * (1 / stride.y));
  return {
    name,
    width: layout.width,
    height: layout.height,
    padding: FOUNDRY_PADDING,
    background: { offsetX: pointy ? 0 : tip, offsetY: pointy ? tip : 0 },
    grid: { type: layout.gridType, size: layout.gridSize, distance: kmPerHex, units: "km" },
    _stats: { coreVersion: FOUNDRY_CORE_VERSION },
    flags: {
      core: { legacyHex: false },
      world: {
        mapaHexagonal: {
          cells: cells.map((c) => {
            const { col, row } = axialToOffset(c, orientation);
            return {
              // An odd padding count flips which lines Foundry shifts.
              i: row - layout.minRow + padRows + (pointy ? 0 : padCols & col & 1),
              j: col - layout.minCol + padCols + (pointy ? padRows & row & 1 : 0),
              biome: BIOME_LABELS[c.biome],
              elevation: c.elevation,
              temperature: c.temperature,
              humidity: c.humidity,
            };
          }),
        },
      },
    },
  };
}

/** No real timestamps, so the same map always zips to the same bytes. */
const ZIP_DATE = (1 << 5) | 1;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Stored, not deflated: the PNG already is. */
export function buildZip(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = files.map((f) => ({ ...f, nameBytes: encoder.encode(f.name), crc: crc32(f.data) }));
  const localSize = entries.reduce((n, e) => n + 30 + e.nameBytes.length + e.data.length, 0);
  const centralSize = entries.reduce((n, e) => n + 46 + e.nameBytes.length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let at = 0;
  const offsets: number[] = [];
  const common = (e: (typeof entries)[number]) => {
    view.setUint16(at, 20, true);
    view.setUint16(at + 2, 0x0800, true);
    view.setUint16(at + 8, ZIP_DATE, true);
    view.setUint32(at + 10, e.crc, true);
    view.setUint32(at + 14, e.data.length, true);
    view.setUint32(at + 18, e.data.length, true);
    view.setUint16(at + 22, e.nameBytes.length, true);
  };
  for (const e of entries) {
    offsets.push(at);
    view.setUint32(at, 0x04034b50, true);
    at += 4;
    common(e);
    at += 26;
    out.set(e.nameBytes, at);
    out.set(e.data, at + e.nameBytes.length);
    at += e.nameBytes.length + e.data.length;
  }
  entries.forEach((e, k) => {
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, 20, true); // made by
    at += 6;
    common(e);
    at += 26; // then comment length, disk, attributes (10 bytes): all 0
    view.setUint32(at + 10, offsets[k], true);
    at += 14;
    out.set(e.nameBytes, at);
    at += e.nameBytes.length;
  });
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, centralSize, true);
  view.setUint32(at + 16, localSize, true);
  return out;
}

/**
 * EXPERIMENTAL: the record follows DungeonFog's open-source FG exporter
 * (square grids only) and FG's image control docs. FG is paid: never checked
 * in a real campaign.
 */
export function buildFguModule(base: string, layout: VttLayout, orientation: Orientation, png: Uint8Array): Uint8Array<ArrayBuffer> {
  const pointy = orientation === Orientation.PointyTop;
  const gridType = pointy ? "hexrow" : "hexcolumn";
  const half = layout.gridType === HEXODDR || layout.gridType === HEXODDQ ? -Math.round(layout.gridSize / 2) : 0;
  const tip = -Math.round(layout.gridSize / (2 * SQRT3));
  const gridOffset = pointy ? `${half},${tip}` : `${tip},${half}`;
  const definition = [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<root version="2.2">`,
    `  <name>${base}</name>`,
    `  <displayname>Mapa hexagonal ${base}</displayname>`,
    `  <author>Mapa hexagonal de biomas</author>`,
    `  <ruleset>Any</ruleset>`,
    `</root>`,
  ].join("\n");
  const db = [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<root version="4.1" dataversion="20210302">`,
    `  <image>`,
    `    <id-00001>`,
    `      <locked type="number">0</locked>`,
    `      <name type="string">${base}</name>`,
    `      <image type="image">`,
    `        <grid>on</grid>`,
    `        <gridtype>${gridType}</gridtype>`,
    `        <gridsize>${layout.gridSize},${layout.gridSize}</gridsize>`,
    `        <gridoffset>${gridOffset}</gridoffset>`,
    `        <gridsnap>on</gridsnap>`,
    `        <layers>`,
    `          <layer>`,
    `            <name>${base}.png</name>`,
    `            <id>0</id>`,
    `            <type>image</type>`,
    `            <bitmap>images/${base}.png</bitmap>`,
    `          </layer>`,
    `        </layers>`,
    `      </image>`,
    `    </id-00001>`,
    `  </image>`,
    `</root>`,
  ].join("\n");
  const encoder = new TextEncoder();
  return buildZip([
    { name: "definition.xml", data: encoder.encode(definition) },
    { name: "db.xml", data: encoder.encode(db) },
    { name: `images/${base}.png`, data: png },
  ]);
}

function readme(base: string, layout: VttLayout, fguGridSize: number, orientation: Orientation, kmPerHex: number): string {
  const pointy = orientation === Orientation.PointyTop;
  return [
    `Mapa hexagonal para mesa virtual`,
    ``,
    `Imagem: ${base}.png (${layout.width} x ${layout.height} px)`,
    `Grade: hexagonal, ${pointy ? "hexágono com ponta para cima" : "hexágono com lado para cima"}, ${layout.gridSize} px entre lados opostos, ${kmPerHex} km por hexágono.`,
    `A imagem é o mapa cortado em retângulo, como no app: a primeira ${pointy ? "coluna" : "fileira"} de hexágonos começa no centro`,
    `e as pontas ${pointy ? "de cima e de baixo" : "da esquerda e da direita"} são cortadas. Uma grade que comece na ponta de um hexágono`,
    `fica ${Math.round(layout.gridSize / (2 * SQRT3))} px ${pointy ? "acima" : "à esquerda"} da imagem (a cena do Foundry já vem assim).`,
    ``,
    `Foundry VTT (v13)`,
    `A cena não leva a imagem dentro dela: o Foundry guarda o fundo de uma cena como um arquivo`,
    `no servidor, e a cena só aponta para ele. Por isso são dois passos.`,
    `1. Na aba Scenes, clique em "Create Scene". Clique com o botão direito na cena nova,`,
    `   escolha "Import Data" e selecione ${base}.foundry.json. A cena vem com o tamanho e a grade hexagonal.`,
    `2. Clique com o botão direito na cena e escolha "Configure". Em "Background Image", clique no`,
    `   ícone de pasta, envie ${base}.png para a pasta que quiser, selecione a imagem e salve.`,
    ``,
    `Fantasy Grounds Unity (experimental: feito pela documentação do Fantasy Grounds, sem teste)`,
    `1. Copie ${base}.mod para a pasta "modules" da pasta de dados do Fantasy Grounds.`,
    `2. Na campanha, ative o módulo em Library > Modules e abra a imagem "${base}" em Images & Maps.`,
    `   O módulo tem a própria imagem, com ${fguGridSize} px entre lados opostos, e a grade já deslocada.`,
    ``,
    `Owlbear Rodeo e Roll20 não importam arquivo com grade hexagonal: use só ${base}.png e configure`,
    `a grade à mão, com a ferramenta de alinhamento de cada um: grade ${pointy ? "hexagonal vertical (ponta para cima)" : "hexagonal horizontal (lado para cima)"},`,
    `${layout.gridSize} px entre lados opostos, alinhada aos hexágonos desenhados.`,
    ``,
  ].join("\r\n");
}

/** Owlbear Rodeo and Roll20 import no file that carries a hex grid: the
 * read-me gives their grid settings. */
export async function downloadVttPackage(
  cells: CellJSON[],
  orientation: Orientation,
  kmPerHex: number,
  base: string,
  rivers: RiverJSON[],
  renderImage: (layout: VttLayout) => Promise<Blob> = (layout) =>
    renderMapPNG(vttImageOptions(cells, orientation, layout.gridSize, rivers)),
): Promise<void> {
  const layout = vttLayout(cells, orientation);
  const png = new Uint8Array(await (await renderImage(layout)).arrayBuffer());
  const fguLayout = vttLayout(cells, orientation, FGU_GRID_SIZE);
  const fguPng = new Uint8Array(await (await renderImage(fguLayout)).arrayBuffer());
  const scene = buildFoundryScene({ cells, orientation, layout, kmPerHex, name: base });
  const encoder = new TextEncoder();
  const zip = buildZip([
    { name: `${base}.png`, data: png },
    { name: `${base}.foundry.json`, data: encoder.encode(JSON.stringify(scene, null, 2)) },
    { name: `${base}.mod`, data: buildFguModule(base, fguLayout, orientation, fguPng) },
    { name: "LEIA-ME.txt", data: encoder.encode(readme(base, layout, fguLayout.gridSize, orientation, kmPerHex)) },
  ]);
  downloadBlob(zip, `${base}-vtt.zip`, "application/zip");
}
