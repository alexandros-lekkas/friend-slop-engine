/** @types/three has no types for this file. Only what is used here. */
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export type Flag = 'LockBorder' | 'Sparse' | 'ErrorAbsolute' | 'Prune' | 'Regularize' | 'Permissive';
  export const MeshoptSimplifier: {
    supported: boolean;
    ready: Promise<void>;
    simplifyWithAttributes(index: Uint32Array, position: Float32Array, stride: number, extra: Float32Array, extraStride: number,
      weights: number[], lock: Uint8Array | null, targetCount: number, targetError: number, flags?: Flag[]): [Uint32Array, number];
  };
}
