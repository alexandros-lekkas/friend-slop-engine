/**
 * Smooth edges for a picture that goes straight to a canvas without smoothing of its own (`antialias: false`). It is drawn into a smoothed
 * buffer and copied over. With post() the canvas should not smooth: on the other path that is memory for nothing, and on NVIDIA cards
 * through OpenGL the browser's own way now and then lost the first things drawn.
 */
import * as THREE from 'three';

export class Smooth {
  private buffer: THREE.WebGLRenderTarget | undefined;

  draw(renderer: THREE.WebGLRenderer, render: () => void): void {
    if (!this.buffer) {
      // The format is named, or Three.js smooths in one and copies into another, which leaves it black.
      this.buffer = new THREE.WebGLRenderTarget(4, 4, { samples: 4, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8', resolveDepthBuffer: false });
      // Drawn into as if it were the canvas: the same shaders, so none has to be made.
      (this.buffer as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    }
    const { width, height } = renderer.domElement;
    this.buffer.setSize(width, height);
    renderer.setRenderTarget(this.buffer);
    render();
    renderer.setRenderTarget(null);
    const gl = renderer.getContext() as WebGL2RenderingContext, { state } = renderer;
    const from = (renderer.properties.get(this.buffer) as { __webglFramebuffer?: WebGLFramebuffer }).__webglFramebuffer;
    if (!from) return;
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  dispose(): void { this.buffer?.dispose(); this.buffer = undefined; }
}
