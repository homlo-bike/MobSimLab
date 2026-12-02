import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { BlendMode } from "./layerStack";

/**
 * Imagery drawn with a blend mode (multiply, screen, darken, lighten, add) over what is drawn under it. MapLibre
 * has no blend modes of its own yet, so this custom layer draws the tiles itself and mixes them on the GPU; only
 * modes the GPU can do directly are offered (no overlay or soft light).
 */

const VERT = `
attribute vec2 a_pos;
attribute vec2 a_uv;
uniform mat4 u_matrix;
varying vec2 v_uv;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}`;

// Multiply and darken mix towards white (no change), the others towards black (no change).
const FRAG = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_opacity;
uniform float u_towardsWhite;
varying vec2 v_uv;
void main() {
  vec4 c = texture2D(u_tex, v_uv);
  float a = c.a * u_opacity;
  vec3 rgb = u_towardsWhite > 0.5 ? mix(vec3(1.0), c.rgb, a) : c.rgb * a;
  gl_FragColor = vec4(rgb, 1.0);
}`;

/** Most tiles drawn at once; at more the layer drops a zoom level. */
const MAX_TILES = 64;
/** Textures kept for tiles out of view, so panning back does not load them again. */
const CACHE = 256;

interface Tile {
  img: HTMLImageElement;
  tex: WebGLTexture | null;
  failed: boolean;
  used: number;
}

/** Purpose: the tile range and zoom to draw for the map's view. */
export function tilesInView(
  bounds: { west: number; south: number; east: number; north: number },
  mapZoom: number,
  tileSize: number,
  minzoom: number,
  maxzoom: number,
): { z: number; tiles: [number, number][] } {
  const merc = (lat: number) => {
    const r = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
  };
  let z = Math.max(minzoom, Math.min(maxzoom, Math.round(mapZoom + Math.log2(512 / tileSize))));
  for (;;) {
    const n = 2 ** z;
    const x0 = Math.floor(((bounds.west + 180) / 360) * n);
    const x1 = Math.floor(((bounds.east + 180) / 360) * n);
    const y0 = Math.max(0, Math.floor(merc(bounds.north) * n));
    const y1 = Math.min(n - 1, Math.floor(merc(bounds.south) * n));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= MAX_TILES || z <= minzoom) {
      const tiles: [number, number][] = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
      return { z, tiles: tiles.slice(0, MAX_TILES * 4) };
    }
    z--;
  }
}

/** Purpose: a WMS, WMTS or XYZ overlay drawn as a MapLibre custom layer with a blend mode. */
export class BlendRasterLayer implements CustomLayerInterface {
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private map: MapLibreMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private readonly cache = new Map<string, Tile>();
  private frame = 0;

  constructor(
    readonly id: string,
    private readonly source: { tiles: string[]; tileSize: number; minzoom: number; maxzoom: number },
    private mode: BlendMode,
    private opacity: number,
  ) {}

  /** Purpose: change the blend mode and opacity without loading the tiles again. */
  set(mode: BlendMode, opacity: number): void {
    this.mode = mode;
    this.opacity = opacity;
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    this.gl = gl;
    const shader = (kind: number, src: string) => {
      const s = gl.createShader(kind)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    this.program = p;
    this.buffer = gl.createBuffer();
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    for (const t of this.cache.values()) {
      t.img.onload = null;
      if (t.tex) gl.deleteTexture(t.tex);
    }
    this.cache.clear();
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.program) gl.deleteProgram(this.program);
    this.map = null;
  }

  /** Purpose: the tile's texture, loading it when first asked; null until it has loaded. */
  private texture(z: number, x: number, y: number): WebGLTexture | null {
    const gl = this.gl!;
    const key = `${z}/${x}/${y}`;
    let t = this.cache.get(key);
    if (!t) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      t = { img, tex: null, failed: false, used: this.frame };
      const tile = t;
      img.onload = () => {
        if (!this.map) return;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        tile.tex = tex;
        this.map.triggerRepaint();
      };
      img.onerror = () => (tile.failed = true);
      img.src = this.url(z, x, y);
      this.cache.set(key, t);
      this.evict();
    }
    t.used = this.frame;
    return t.tex;
  }

  private url(z: number, x: number, y: number): string {
    const tpl = this.source.tiles[(x + y) % this.source.tiles.length]!;
    const abs = tpl.startsWith("/") ? `${window.location.origin}${tpl}` : tpl;
    return abs.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
  }

  private evict(): void {
    if (this.cache.size <= CACHE) return;
    const old = [...this.cache.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [k, t] of old.slice(0, this.cache.size - CACHE)) {
      if (t.tex) this.gl?.deleteTexture(t.tex);
      t.img.onload = null;
      this.cache.delete(k);
    }
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const map = this.map;
    if (!map || !this.program || this.opacity <= 0) return;
    this.frame++;
    const b = map.getBounds();
    const { z, tiles } = tilesInView(
      { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() },
      map.getZoom(),
      this.source.tileSize,
      this.source.minzoom,
      this.source.maxzoom,
    );
    const n = 2 ** z;
    // Not MapLibre's vertex array: its own state would take these attributes.
    gl.bindVertexArray(null);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.program, "u_matrix"),
      false,
      // Takes mercator coordinates 0..1, as the quads below are (modelViewProjectionMatrix is in world pixels).
      args.defaultProjectionData.mainMatrix,
    );
    gl.uniform1f(gl.getUniformLocation(this.program, "u_opacity"), this.opacity);
    const white = this.mode === "multiply" || this.mode === "darken";
    gl.uniform1f(gl.getUniformLocation(this.program, "u_towardsWhite"), white ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(this.program, "u_tex"), 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    if (this.mode === "multiply") gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    else if (this.mode === "screen") gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    else if (this.mode === "add") gl.blendFunc(gl.ONE, gl.ONE);
    else if (this.mode === "darken" || this.mode === "lighten") {
      gl.blendEquation(this.mode === "darken" ? gl.MIN : gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
    } else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const pos = gl.getAttribLocation(this.program, "a_pos");
    const uv = gl.getAttribLocation(this.program, "a_uv");
    gl.enableVertexAttribArray(pos);
    gl.enableVertexAttribArray(uv);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
    gl.activeTexture(gl.TEXTURE0);
    for (const [x, y] of tiles) {
      const wx = ((x % n) + n) % n;
      // The tile itself, else the nearest loaded parent tile's part of it.
      let tex: WebGLTexture | null = null;
      let [u0, v0, u1, v1] = [0, 0, 1, 1];
      for (let up = 0; up <= Math.min(4, z - this.source.minzoom) && !tex; up++) {
        const s = 2 ** up;
        const [px, py] = [Math.floor(wx / s), Math.floor(y / s)];
        tex = up === 0 ? this.texture(z, wx, y) : (this.cache.get(`${z - up}/${px}/${py}`)?.tex ?? null);
        if (tex && up) [u0, v0, u1, v1] = [(wx % s) / s, (y % s) / s, ((wx % s) + 1) / s, ((y % s) + 1) / s];
      }
      if (!tex) continue;
      const [x0, y0, x1, y1] = [x / n, y / n, (x + 1) / n, (y + 1) / n];
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([x0, y0, u0, v0, x1, y0, u1, v0, x0, y1, u0, v1, x1, y1, u1, v1]),
        gl.DYNAMIC_DRAW,
      );
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.blendEquation(gl.FUNC_ADD);
    gl.disableVertexAttribArray(pos);
    gl.disableVertexAttribArray(uv);
  }
}
