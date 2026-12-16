/**
 * The whole Earth is drawn by one fragment shader over a full-screen triangle: each pixel casts a ray,
 * meets the sphere (or misses it), and lights what it meets. No mesh, so the sphere is perfectly round at
 * any zoom, and the atmosphere, clouds and stars come from the same ray.
 */
export const vertex = /* glsl */ `#version 300 es
in vec2 aPos;
out vec2 vScreen;
void main() { vScreen = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const fragment = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec2 vScreen;
out vec4 outColor;

uniform vec3 uCamPos, uCamF, uCamR, uCamU;
uniform vec2 uTan;
uniform vec2 uShift;     // the globe's centre moved from the screen's centre (-1..1 units)
uniform vec3 uSun;
uniform float uTime;
uniform sampler2D uDay, uNight, uMask, uDetail, uNightDetail;
uniform vec4 uDetailBox;   // lon0, lat0, lon1, lat1 in radians
uniform float uDetailOn;
uniform float uNightDetailOn; // the 500 m night lights are in the same detail window
uniform float uHover;      // country id under the pointer, 0 for none
uniform float uSelected;   // country id picked
uniform float uBorders;    // 0..1, stronger when zoomed in
uniform float uClouds;     // 0..1
uniform sampler2D uSky;    // yesterday's real clouds: red cloud, green where a satellite saw anything
uniform float uSkyOn;
uniform float uExposure;   // brighter close to the ground where the sun is low, as an eye adapts
uniform float uFar;        // 1 when the whole Earth is in view, 0 close to the ground

const float PI = 3.14159265359;
const float R_ATM = 1.028;

// ---- noise for clouds and stars ----
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return v;
}

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

// Equirectangular look-up without the seam line at ±180°: take the gradients from whichever of the two
// u's is continuous here.
vec4 sampleWorld(sampler2D tex, vec2 uv) {
  vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 dx = dFdx(uv), dy = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  bool useAlt = abs(dx.x) + abs(dy.x) > abs(dx2.x) + abs(dy2.x);
  return textureGrad(tex, uv, useAlt ? dx2 : dx, useAlt ? dy2 : dy);
}

vec3 stars(vec3 rd) {
  vec3 p = rd * 220.0;
  vec3 cell = floor(p);
  float h = hash(cell);
  vec3 c = cell + vec3(hash(cell + 3.1), hash(cell + 7.7), hash(cell + 11.3));
  float d = length(p - c);
  float s = smoothstep(0.09, 0.0, d) * step(0.965, h) * (0.4 + 0.6 * hash(cell + 2.0));
  float band = exp(-pow(rd.y * 0.9 + rd.x * 0.45, 2.0) * 9.0) * fbm(rd * 5.0);
  return vec3(s) * vec3(0.9, 0.95, 1.1) + band * vec3(0.05, 0.06, 0.09);
}

// How much air a ray passes through on its way past the planet: light scattered towards the eye.
vec3 atmosphere(vec3 ro, vec3 rd, float tEnd) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - R_ATM * R_ATM;
  float h = b * b - c;
  if (h < 0.0) return vec3(0.0);
  h = sqrt(h);
  float t0 = max(-b - h, 0.0), t1 = min(-b + h, tEnd);
  if (t1 <= t0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  const int STEPS = 10;
  float dt = (t1 - t0) / float(STEPS);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * (t0 + dt * (float(i) + 0.5));
    float height = max(length(p) - 1.0, 0.0) / (R_ATM - 1.0);
    float density = exp(-height * 4.0);
    float lit = smoothstep(-0.25, 0.35, dot(normalize(p), uSun));
    sum += density * lit * dt;
  }
  float mu = dot(rd, uSun);
  float rayleigh = 0.75 * (1.0 + mu * mu);
  float mie = 0.08 / pow(1.0 + 0.81 - 1.8 * mu, 1.5);
  vec3 blue = vec3(0.18, 0.42, 1.0);
  return sum * 26.0 * (blue * rayleigh + vec3(1.0, 0.78, 0.55) * mie);
}

void main() {
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamF + (vScreen.x - uShift.x) * uTan.x * uCamR + (vScreen.y - uShift.y) * uTan.y * uCamU);

  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.0;
  float h = b * b - c;
  vec3 col;

  if (h < 0.0) {
    col = stars(rd) + atmosphere(ro, rd, 1e9);
  } else {
    float t = -b - sqrt(h);
    vec3 n = normalize(ro + rd * t);
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float lon = atan(n.x, n.z);
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);

    vec3 day = toLinear(sampleWorld(uDay, uv).rgb);
    vec3 lights = toLinear(sampleWorld(uNight, uv).rgb);
    float sharpLights = 0.0; // 1 where the 500 m night lights replace the 3 km picture
    if ((uDetailOn > 0.5 || uNightDetailOn > 0.5) && lon > uDetailBox.x && lon < uDetailBox.z && lat > uDetailBox.y && lat < uDetailBox.w) {
      vec2 duv = vec2((lon - uDetailBox.x) / (uDetailBox.z - uDetailBox.x), (uDetailBox.w - lat) / (uDetailBox.w - uDetailBox.y));
      vec2 edge = min(duv, 1.0 - duv);
      float fade = smoothstep(0.0, 0.04, min(edge.x, edge.y));
      if (uDetailOn > 0.5) day = mix(day, toLinear(texture(uDetail, duv).rgb), fade);
      if (uNightDetailOn > 0.5) { lights = mix(lights, toLinear(texture(uNightDetail, duv).rgb), fade); sharpLights = fade; }
    }
    vec4 mask = sampleWorld(uMask, uv);
    float land = mask.r;
    float water = 1.0 - smoothstep(0.35, 0.65, land);
    ivec2 ts = textureSize(uMask, 0);
    float id = floor(texelFetch(uMask, ivec2(uv * vec2(ts)) % ts, 0).b * 255.0 + 0.5);

    float ndl = dot(n, uSun);
    float dayAmt = smoothstep(-0.10, 0.20, ndl);
    float twilight = smoothstep(-0.18, 0.05, ndl) * (1.0 - smoothstep(0.05, 0.30, ndl));

    // Clouds drift eastward; their shadows fall a little away from the sun.
    float spin = uTime * 0.004;
    mat3 rot = mat3(cos(spin), 0.0, -sin(spin), 0.0, 1.0, 0.0, sin(spin), 0.0, cos(spin));
    vec3 cp = rot * n * 3.2;
    float cloud = smoothstep(0.56, 0.82, fbm(cp + fbm(cp * 1.7) * 0.6)) * uClouds;
    float shadow = smoothstep(0.52, 0.78, fbm(rot * (n - uSun * 0.01) * 3.2 + fbm(rot * (n - uSun * 0.01) * 5.44) * 0.6)) * uClouds;
    // Yesterday's real clouds wherever a satellite saw the Earth; the drawn ones only in the polar night.
    if (uSkyOn > 0.5) {
      vec4 sky = sampleWorld(uSky, uv);
      float seen = smoothstep(0.0, 1.0, sky.g); // fades in from the edge of what the satellites saw (clouds.ts feather)
      vec3 sn = normalize(n - uSun * 0.01);
      vec2 suv = vec2(atan(sn.x, sn.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(sn.y, -1.0, 1.0)) / PI);
      // Close to the ground the 10 km picture would be a white blur over the town: you come down under them.
      float over = (0.15 + 0.85 * uFar) * uClouds;
      cloud = mix(cloud, sky.r * over, seen);
      shadow = mix(shadow, sampleWorld(uSky, suv).r * over, seen);
    }

    vec3 albedo = day * (1.0 - 0.45 * shadow);
    // A low winter sun still lights the ground: a gentle curve instead of a straight line.
    vec3 diffuse = albedo * (pow(max(ndl, 0.0), 0.65) * 1.3 + 0.015);
    // Skylight: the whole bright sky lights the ground too, so a low sun still shows the land clearly.
    diffuse += albedo * vec3(0.55, 0.7, 1.0) * 0.35 * dayAmt;
    diffuse += albedo * vec3(1.0, 0.45, 0.2) * twilight * 0.25;

    // Sun glint on water: a sharp hot spot inside a wide soft sheen.
    vec3 hv = normalize(uSun - rd);
    float nh = max(dot(n, hv), 0.0);
    vec3 glint = vec3(1.0, 0.9, 0.75) * water * (pow(nh, 400.0) * 2.0 + pow(nh, 40.0) * 0.12) * dayAmt * (1.0 - cloud);

    // City lights only once the sun is down. Up close the 3 km picture would show its pixels, so it fades,
    // unless the sharp 500 m lights have arrived.
    float lightsOn = 1.0 - smoothstep(-0.06, 0.04, ndl);
    // The sharp lights are much brighter than the base picture in big cities (Osaka, Tokyo): a soft roll-off
    // keeps their cores from burning out to white while small towns stay as bright as before.
    vec3 glow = mix(lights * (0.35 + 0.65 * uFar), (1.0 - exp(-lights * 1.6)) * 0.55, sharpLights);
    vec3 city = glow * vec3(1.0, 0.72, 0.42) * 2.4 * lightsOn * (1.0 - 0.7 * cloud);

    vec3 cloudCol = vec3(0.95) * (max(ndl, 0.0) * 1.2 + 0.02) + vec3(1.0, 0.5, 0.25) * twilight * 0.3;
    col = mix(diffuse + glint + city, cloudCol, cloud * 0.85);

    // Borders and the country under the pointer.
    float border = mask.g;
    // The country picture is coarse (about 10 km a pixel): its tint and lines fade out close to the ground.
    float hover = (uHover > 0.5 && abs(id - uHover) < 0.5) ? uFar : 0.0;
    float sel = (uSelected > 0.5 && abs(id - uSelected) < 0.5) ? uFar : 0.0;
    vec3 tint = vec3(1.0, 0.69, 0.29);
    col = mix(col, col + tint * 0.10 * (0.4 + dayAmt), hover * 0.9);
    col = mix(col, col + tint * 0.16 * (0.4 + dayAmt), sel);
    col = mix(col, mix(vec3(0.85, 0.9, 1.0) * (0.25 + dayAmt * 0.6), tint, max(hover, sel)), border * (uBorders * 0.55 + max(hover, sel) * 0.5) * uFar);

    // Air between the eye and the ground: thin straight down, thick at the rim.
    float rim = 1.0 - max(dot(n, -rd), 0.0);
    col += atmosphere(ro, rd, t) * (0.25 + 0.75 * rim * rim);
  }

  col = aces(col * 1.05 * uExposure);
  outColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
}
`;
