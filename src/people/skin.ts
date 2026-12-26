/**
 * How people take light. One material for all of it: soft light that creeps round skin and turns warm where it ends, matt
 * cloth with a pale fuzz at its edges, broad highlights on leather and metal, and shade kept in every point for under
 * chins, sleeves and hems. What a point is made of and how open it is stand in the fourth number of its colour (mould.ts).
 */
import * as THREE from 'three';

/**
 * With smoothed edges a pixel may be worked out just outside its triangle, and beside a thin one the colour there is
 * stretched to anything at all. `centroid` stays inside, and what a part is made of is never blended.
 */
const inside = (chunk: string) => chunk.replace(/varying/g, 'centroid varying');

const LIGHT = `
  vec3 creep = vec3(0.0);
  float fuzz = 0.0;
  float open = 1.0;
  float gleam = 1.0;
  float shy = 0.3;
  // Slow waves folded into each other: creases without a picture.
  float waves(vec3 p) { p += 1.7 * sin(p.yzx * 0.61 + vec3(0.0, 2.1, 4.3)); vec3 q = sin(p); return (q.x * q.y + q.y * q.z + q.z * q.x) * 0.5; }
  void RE_Direct_Person(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
    float facing = dot(geometryNormal, directLight.direction);
    vec3 bent = saturate((facing + creep) / (1.0 + creep));
    vec3 light = directLight.color * (shy + (1.0 - shy) * open);
    reflectedLight.directDiffuse += light * bent * BRDF_Lambert(material.diffuseContribution);
    if (facing > 0.0) reflectedLight.directSpecular += light * open * facing * gleam * min(BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material), vec3(4.0));
    #ifndef PLAIN
      reflectedLight.directSpecular += light * bent * fuzz * (0.05 + 0.5 * material.diffuseContribution) * RECIPROCAL_PI;
    #endif
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Person`;

/** `plain` leaves out threads and creases, for a weak machine. */
export function skinned(plain: boolean, map: THREE.Texture | null = null): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, map });
  if (plain) material.defines = { ...material.defines, PLAIN: '' };
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nflat varying float vKind;')
      .replace('#include <color_pars_vertex>', inside(THREE.ShaderChunk.color_pars_vertex))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;\nvKind = floor(color.a * 255.0 / 32.0 + 0.02);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nflat varying float vKind;')
      .replace('#include <color_pars_fragment>', inside(THREE.ShaderChunk.color_pars_fragment))
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${LIGHT}`)
      .replace('#include <color_fragment>', `
        float kind = vKind;
        vec3 paint = saturate(vColor.rgb);
        bool white = kind == 0.0 && paint.r > 0.8, flesh = kind == 1.0, cloth = kind == 2.0, hide = kind == 3.0, metal = kind == 4.0, glow = kind == 5.0, hair = kind == 6.0, gloss = kind == 7.0, dark = kind == 0.0;
        diffuseColor.rgb *= paint * paint;
        if (!glow && !dark) open = saturate((vColor.a * 255.0 - kind * 32.0) / 30.0);
        creep = flesh ? vec3(0.4, 0.22, 0.16) : cloth || hair ? vec3(0.16) : vec3(0.1);
        gleam = flesh ? 1.15 : hide ? 1.6 : cloth ? 0.6 : dark ? 0.0 : 1.0;
        // Where skin meets skin the light that gets out has been through it, and is red.
        // Simple bodies have few points, so shade there runs far over the skin: only a little of it.
        #ifdef PLAIN
          if (flesh) open = 0.6 + 0.4 * open;
        #else
          if (flesh) diffuseColor.rgb *= mix(vec3(1.08, 0.7, 0.52), vec3(1.0), smoothstep(0.1, 0.85, open));
        #endif
        shy = flesh ? 0.3 : 0.12;
        float crease = 0.0;
        #ifndef PLAIN
          if (cloth || hide) {
            crease = waves(vRest * 11.0) * 0.8;
            diffuseColor.rgb *= 1.0 + crease * (hide ? 0.12 : 0.02);
          }
          if (cloth) {
            // Threads, only while they are wide enough to see.
            vec3 thread = vRest * 1500.0;
            float seen = 1.0 - smoothstep(1.2, 3.2, length(fwidth(thread)));
            if (seen > 0.0) diffuseColor.rgb *= 1.0 + 0.13 * seen * (sin(thread.x + thread.z) * sin(thread.y));
          }
        #endif`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = flesh ? 0.5 : cloth ? 0.95 : hide ? 0.48 - 0.2 * crease : metal ? 0.42 : hair ? 0.62 : gloss ? 0.24 : 0.85;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal ? 0.55 : 0.0;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // The whites of eyes: all of one takes the same light, or half of it goes grey like a bead.
        if (white) normal = normalize(mix(normal, vec3(0.0, 0.3, 0.95), 0.88));
        #ifndef PLAIN
          // The height is the same everywhere and only its strength differs, or it would jump where two parts meet.
          float bump = waves(vRest * vec3(19.0, 31.0, 19.0));
          vec2 slope = clamp(vec2(dFdx(bump), dFdy(bump)), -0.5, 0.5) * (cloth ? 0.004 : hide ? 0.003 : 0.0);
          vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 bent = abs(det) * normal + sign(det) * (slope.x * r1 + slope.y * r2);
          if ((cloth || hide) && dot(bent, bent) > 1e-20) normal = normalize(bent);
        #endif`)
      .replace('#include <lights_physical_fragment>', `
        float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
        // Round limbs: the sides that turn away are deeper, and on skin redder, whatever light there is. The pale rim comes on top.
        float aside = smoothstep(0.2, 0.95, edge);
        diffuseColor.rgb *= mix(vec3(1.0), flesh ? vec3(0.72, 0.55, 0.46) : cloth || hair ? vec3(0.68, 0.66, 0.66) : vec3(1.0), aside);
        #include <lights_physical_fragment>
        fuzz = cloth || hair ? edge * edge * edge : flesh ? 1.2 * edge * edge * edge : 0.0;`)
      .replace('#include <aomap_fragment>', `
        // In a fold of skin light bounces about and comes out redder.
        vec3 shut = flesh ? pow(vec3(open), vec3(0.9, 1.35, 1.5)) : vec3(pow(open, 1.9));
        if (flesh) {
          float under = saturate(-dot(normal, viewMatrix[1].xyz));
          shut *= mix(vec3(1.0), 1.2 * sqrt(diffuseColor.rgb / max(diffuseColor.r, 0.02)), 0.6 + 0.4 * under) * (1.0 + 1.6 * under);
        }
        reflectedLight.indirectDiffuse *= shut;
        reflectedLight.indirectSpecular *= flesh ? open * 1.35 : open;`)
      .replace('#include <opaque_fragment>', `
        vec3 base = max(diffuseColor.rgb, vec3(0.012));
        // Never burnt out, however near a lamp is.
        float lum = dot(outgoingLight, vec3(0.3, 0.55, 0.15)) / dot(base, vec3(0.3, 0.55, 0.15));
        outgoingLight *= lum > 0.75 ? (0.75 + (lum - 0.75) / (1.0 + (lum - 0.75) * 0.6)) / lum : 1.0;
        if (glow) outgoingLight = diffuseColor.rgb * 1.7;
        if (white) outgoingLight += 0.12;
        // One pixel that is not a number, or far too bright, would become a white blot in a glow pass.
        vec3 sane = min(outgoingLight, vec3(8.0));
        if ((floatBitsToUint(sane.x + sane.y + sane.z) & 0x7fffffffu) >= 0x7f800000u) sane = base * 0.2;
        outgoingLight = max(sane, vec3(0.0));
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `person ${plain}`;
  return material;
}
