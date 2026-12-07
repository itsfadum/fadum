(() => {
  const canvas = document.querySelector('.home-wave-canvas');
  if (!canvas) return;
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
  if (!gl) return;

  const vertexSource = `
    precision highp float;
    attribute vec2 aGrid;
    uniform float uTime;
    uniform vec2 uResolution;
    varying float vLight;
    varying float vDepth;
    varying float vRidge;

    float heightAt(float x, float d, float t) {
      float envelope = smoothstep(-0.95, -0.18, d) * (1.0 - smoothstep(0.82, 1.0, d));
      float swellA = sin(x * 2.25 + d * 3.1 + t * 0.48) * 0.17;
      float swellB = sin(x * 4.15 - d * 2.0 - t * 0.32) * 0.075;
      float swellC = cos(x * 1.35 + d * 6.0 + t * 0.22) * 0.045;
      float traveling = sin(x * 1.55 - t * 0.28 + sin(d * 4.0) * 0.55) * 0.09;
      float ridge = exp(-pow((x + 0.42 + sin(t * 0.12) * 0.22) * 1.45, 2.0)) * 0.12;
      return (swellA + swellB + swellC + traveling + ridge) * envelope;
    }

    vec3 surfacePoint(float x, float d, float t) {
      float z = heightAt(x, d, t);
      return vec3(x, d, z);
    }

    void main() {
      float x = (aGrid.x - 0.5) * 3.25;
      float d = aGrid.y;
      float t = uTime;
      vec3 p = surfacePoint(x, d, t);
      float eps = 0.006;
      vec3 px = surfacePoint(x + eps, d, t) - surfacePoint(x - eps, d, t);
      vec3 pd = surfacePoint(x, d + eps, t) - surfacePoint(x, d - eps, t);
      vec3 normal = normalize(cross(px, pd));
      if (normal.z < 0.0) normal = -normal;

      // Perspective camera looking down onto a continuous, undulating surface.
      float perspective = 1.34 - d * 0.62;
      float scale = 1.0 / perspective;
      float screenX = x * 0.90 * scale;
      float screenY = 0.34 - d * 1.28 + p.z * 0.88 * scale;
      // Use the full canvas width for the mesh. The previous aspect-ratio
      // division compressed the wave into the center of wide desktop screens.
      gl_Position = vec4(screenX, screenY, 0.0, 1.0);

      vec3 lightDir = normalize(vec3(-0.38, -0.52, 0.78));
      float diffuse = max(dot(normal, lightDir), 0.0);
      float facing = max(normal.z, 0.0);
      float crest = smoothstep(0.08, 0.72, diffuse * 0.68 + facing * 0.32);
      float edgeFade = 1.0;
      float depthFade = smoothstep(0.0, 0.2, d) * (1.0 - smoothstep(0.86, 1.0, d));
      vLight = 0.22 + diffuse * 0.72 + crest * 0.28;
      vDepth = depthFade * edgeFade;
      vRidge = crest;
    }
  `;

  const fragmentSource = `
    precision highp float;
    varying float vLight;
    varying float vDepth;
    varying float vRidge;
    void main() {
      vec3 deepBlue = vec3(0.035, 0.095, 0.25);
      vec3 electricBlue = vec3(0.14, 0.36, 0.82);
      vec3 iceBlue = vec3(0.46, 0.67, 1.0);
      vec3 color = mix(deepBlue, electricBlue, clamp(vLight * 0.66, 0.0, 1.0));
      color = mix(color, iceBlue, vRidge * 0.39);
      // A modest visibility lift makes the mesh recognizable without competing
      // with the homepage typography or cards.
      float alpha = (0.30 + vLight * 0.36 + vRidge * 0.30) * vDepth;
      gl_FragColor = vec4(color, alpha);
    }
  `;

  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('Wave shader compile failed:', gl.getShaderInfoLog(s));
      gl.deleteShader(s);
      return null;
    }
    return s;
  }
  const vs = shader(gl.VERTEX_SHADER, vertexSource);
  const fs = shader(gl.FRAGMENT_SHADER, fragmentSource);
  if (!vs || !fs) return;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);

  const columns = 190, rows = 96;
  const vertices = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= columns; c++) vertices.push(c / columns, r / rows);
  }
  const indices = [];
  // Horizontal contour rows.
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c;
      indices.push(a, a + 1);
    }
  }
  // Crosswise lines wrap over the same surface to reveal its 3D topology.
  for (let c = 0; c <= columns; c++) {
    for (let r = 0; r < rows; r++) {
      const a = r * (columns + 1) + c;
      indices.push(a, a + columns + 1);
    }
  }
  const vertexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  const aGrid = gl.getAttribLocation(program, 'aGrid');
  gl.enableVertexAttribArray(aGrid);
  gl.vertexAttribPointer(aGrid, 2, gl.FLOAT, false, 0, 0);
  const uTime = gl.getUniformLocation(program, 'uTime');
  const uResolution = gl.getUniformLocation(program, 'uResolution');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uResolution, canvas.width, canvas.height);
  }
  // Resize only with the viewport. Hover animations on the destination cards
  // can change layout/compositing; observing the canvas itself can reset its
  // WebGL drawing buffer mid-transition and make the mesh flicker.
  window.addEventListener('resize', resize, { passive: true });
  resize();

  function render(now) {
    if (document.hidden) { requestAnimationFrame(render); return; }
    if (!reducedMotion && now - last < 32) { requestAnimationFrame(render); return; }
    last = now;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(uTime, reducedMotion ? 0.0 : now * 0.00034);
    gl.drawElements(gl.LINES, indices.length, gl.UNSIGNED_SHORT, 0);
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);
})();
