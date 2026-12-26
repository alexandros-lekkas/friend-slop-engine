/** Sky, light, haze, post-processing, water, weather and ground. Call `sky` and `post` before the first frame. */
export { sky, skyOf, Sky, CLOUDS_GLSL, type SkyOptions } from './sky.ts';
export { palette, sunWay, hourOf, type Palette, type SkyLook, type Time } from './palette.ts';
export { post, plan, Post, type PostOptions, type Grade, type Plan } from './post.ts';
/** AMD's upscaler as two shaders, for a game with passes of its own. They read `source` at `uv0`; EASU enlarges, RCAS sharpens. */
export { EASU, RCAS } from './fsr.ts';
export { water, Water, type WaterOptions } from './water.ts';
export { weather, Weather, type WeatherState } from './weather.ts';
export { detail, type DetailOptions } from './ground.ts';
export { dry, airUniforms, noiseMap, AIR_GLSL, type LookStage } from './air.ts';
