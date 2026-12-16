import { fragment, vertex } from './shaders';
import { cameraOf, direction, type View } from './geo';
import type { Country } from './topo';

interface RawPixels { raw: true; data: Uint8Array; w: number; h: number }
const isRaw = (s: unknown): s is RawPixels => typeof s === 'object' && s !== null && 'raw' in s;

/** Everything the GPU needs, kept in one place. */
export class Globe {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private tex: Record<string, WebGLTexture> = {};
  private detailBox: [number, number, number, number] = [0, 0, 0, 0];
  private detailOn = false;
  private nightDetailOn = false;
  /** Country id at each pixel of the mask, for finding the country under the pointer on the CPU. */
  ids: Uint8Array | null = null;
  maskSize: [number, number] = [0, 0];

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.prog = this.link(vertex, fragment);
    gl.useProgram(this.prog);
    for (const name of ['uCamPos', 'uCamF', 'uCamR', 'uCamU', 'uTan', 'uSun', 'uTime', 'uDay', 'uNight', 'uMask', 'uDetail', 'uNightDetail', 'uDetailBox', 'uDetailOn', 'uNightDetailOn', 'uHover', 'uSelected', 'uBorders', 'uClouds', 'uSky', 'uSkyOn', 'uShift', 'uFar', 'uExposure'])
      this.u[name] = gl.getUniformLocation(this.prog, name);
    // One triangle that covers the screen.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const [name, unit] of [['uDay', 0], ['uNight', 1], ['uMask', 2], ['uDetail', 3], ['uNightDetail', 4], ['uSky', 5]] as const) {
      this.tex[name] = this.blank(unit);
      gl.uniform1i(this.u[name], unit);
    }
  }

  private link(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    return p;
  }

  private blank(unit: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([6, 10, 20, 255]));
    return t;
  }

  private upload(name: string, unit: number, source: TexImageSource | RawPixels, mips = true) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.tex[name]);
    if (isRaw(source)) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.w, source.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, name === 'uDetail' || name === 'uNightDetail' ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }

  /** The largest picture size this device's graphics card takes. */
  get maxTexture(): number { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE); }

  async loadImages(day: string, night: string) {
    const load = (src: string) => new Promise<HTMLImageElement>((ok, fail) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error(src));
      img.src = src;
    });
    const [d, n] = await Promise.all([load(day), load(night)]);
    this.upload('uDay', 0, d);
    this.upload('uNight', 1, n);
  }

  /** Yesterday's real clouds (see clouds.ts): red is cloud, green is where a satellite saw anything. */
  setClouds(map: RawPixels) {
    this.upload('uSky', 5, map);
    this.skyOn = true;
  }
  private skyOn = false;

  /** Land in red, borders in green, each country's number in blue, drawn once from the borders file. */
  buildMask(countries: Country[], w: number, h: number) {
    const draw = (paint: (g: CanvasRenderingContext2D) => void) => {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      paint(g);
      return g.getImageData(0, 0, w, h).data;
    };
    const path = (g: CanvasRenderingContext2D, c: Country) => {
      g.beginPath();
      for (const poly of c.polygons) for (const ring of poly) ring.forEach(([lon, lat], i) => {
        const x = ((lon + 180) / 360) * w, y = ((90 - lat) / 180) * h;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
    };
    const land = draw((g) => { g.fillStyle = '#fff'; for (const c of countries) { path(g, c); g.fill('evenodd'); } });
    const borders = draw((g) => { g.strokeStyle = '#fff'; g.lineWidth = Math.max(1, w / 4096); g.lineJoin = 'round'; for (const c of countries) { path(g, c); g.stroke(); } });
    const ids = draw((g) => { g.imageSmoothingEnabled = false; for (const c of countries) { g.fillStyle = `rgb(${c.id},${c.id},${c.id})`; path(g, c); g.fill('evenodd'); } });
    const out = new Uint8Array(w * h * 4);
    this.ids = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = land[i * 4];
      out[i * 4 + 1] = borders[i * 4];
      out[i * 4 + 2] = ids[i * 4];
      out[i * 4 + 3] = 255;
      this.ids[i] = ids[i * 4];
    }
    this.maskSize = [w, h];
    this.upload('uMask', 2, { raw: true, data: out, w, h });
  }

  countryAt(lat: number, lon: number): number {
    if (!this.ids) return 0;
    const [w, h] = this.maskSize;
    const x = Math.min(w - 1, Math.max(0, Math.floor(((lon + 180) / 360) * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * h)));
    return this.ids[y * w + x];
  }

  /** The close-up window: the land by day and the lights at night, either may be missing. */
  setDetail(day: TexImageSource | null, night: TexImageSource | null = null, box?: [number, number, number, number]) {
    if ((!day && !night) || !box) { this.detailOn = this.nightDetailOn = false; return; }
    if (day) this.upload('uDetail', 3, day, false);
    if (night) this.upload('uNightDetail', 4, night, false);
    const r = Math.PI / 180;
    this.detailBox = [box[0] * r, box[1] * r, box[2] * r, box[3] * r];
    this.detailOn = !!day;
    this.nightDetailOn = !!night;
  }

  render(view: View, sun: { lat: number; lon: number }, opts: { time: number; hover: number; selected: number; clouds: number; fovY: number; shift: [number, number] }) {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    const cam = cameraOf(view);
    const tanY = Math.tan(opts.fovY / 2), tanX = tanY * (w / h);
    gl.uniform3fv(this.u.uCamPos, cam.pos);
    gl.uniform3fv(this.u.uCamF, cam.f);
    gl.uniform3fv(this.u.uCamR, cam.r);
    gl.uniform3fv(this.u.uCamU, cam.u);
    gl.uniform2f(this.u.uTan, tanX, tanY);
    gl.uniform3fv(this.u.uSun, direction(sun.lat, sun.lon));
    gl.uniform1f(this.u.uTime, opts.time);
    gl.uniform4fv(this.u.uDetailBox, this.detailBox);
    gl.uniform1f(this.u.uDetailOn, this.detailOn ? 1 : 0);
    gl.uniform1f(this.u.uNightDetailOn, this.nightDetailOn ? 1 : 0);
    gl.uniform1f(this.u.uHover, opts.hover);
    gl.uniform1f(this.u.uSelected, opts.selected);
    gl.uniform1f(this.u.uBorders, Math.max(0, Math.min(1, (1.6 - view.alt) / 1.2)));
    gl.uniform1f(this.u.uClouds, opts.clouds);
    gl.uniform1f(this.u.uSkyOn, this.skyOn ? 1 : 0);
    gl.uniform2f(this.u.uShift, opts.shift[0], opts.shift[1]);
    const far = Math.max(0, Math.min(1, (view.alt - 0.08) / 0.4));
    gl.uniform1f(this.u.uFar, far);
    // How bright the ground under the camera is lit (same curve as the shader), and the exposure that evens it out.
    const s = direction(sun.lat, sun.lon), here = direction(view.lat, view.lon);
    const ndl = s[0] * here[0] + s[1] * here[1] + s[2] * here[2];
    const dayAmt = Math.max(0, Math.min(1, (ndl + 0.1) / 0.3));
    const light = Math.max(0, ndl) ** 0.65 * 1.3 + 0.35 * dayAmt;
    const adapt = dayAmt > 0.2 ? Math.max(1, Math.min(2.6, 0.95 / Math.max(light, 0.05))) : 1;
    gl.uniform1f(this.u.uExposure, 1 + (adapt - 1) * (1 - far));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { tanX, tanY, cam };
  }
}
