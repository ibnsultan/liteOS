/**
 * Photos: finding the subject
 *
 * A module worker that runs the background-removal model on this device (OS.components, "model.background-removal":
 * U2-Net small, MODNet, ISNet or RMBG-1.4, whichever an administrator approved) with ONNX Runtime Web, which comes in
 * the same component. Every file is read from the browser's cache (Cache Storage, comp.cache, keys comp.base + file),
 * never from the network: the runtime and its WebAssembly loader are imported from blobs of the cached files.
 *
 * The component's model.json says how to feed its model: { model, runtime, size: [w, h], mean, std, normalizeOutput }.
 * The picture is squeezed to that size, its colours normalised (value / 255 - mean) / std, and the model's first
 * output is the subject's mask at that size (stretched over the picture by retouch.js). Runs on one thread: pages here
 * aren't cross-origin isolated, so WebAssembly threads aren't available.
 *
 * In: { id, comp, bitmap } (an ImageBitmap of the picture, given over). Out: { id, ok, mask } (an ImageBitmap of the
 * model's size, white, its alpha the subject) or { id, ok: false, error }.
 */
let comp = null;
let spec = null;
let ort = null;
let session = null;

const fileUrl = (c, name) => c.base + name.split('/').map(encodeURIComponent).join('/');

async function boot(c) {
  session = null;
  comp = c;
  const cache = await caches.open(c.cache);
  const get = async (name) => {
    const res = await cache.match(fileUrl(c, name));
    if (!res) throw new Error(name + ' of ' + c.name + ' isn’t on this device. Get it again in the Store.');
    return res;
  };
  const blobUrl = async (name, type) => URL.createObjectURL(new Blob([await (await get(name)).arrayBuffer()], { type }));
  spec = await (await get('model.json')).json();
  ort = await import(await blobUrl(spec.runtime, 'text/javascript'));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = {
    mjs: await blobUrl('ort-wasm-simd-threaded.mjs', 'text/javascript'),
    wasm: await blobUrl('ort-wasm-simd-threaded.wasm', 'application/wasm'),
  };
  const model = await (await get(spec.model)).arrayBuffer();
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

async function find(bitmap) {
  const [W, H] = spec.size;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0, W, H);
  bitmap.close();
  const px = g.getImageData(0, 0, W, H).data;
  const n = W * H;
  const input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < 3; ch++) input[ch * n + i] = (px[i * 4 + ch] / 255 - spec.mean[ch]) / spec.std[ch];
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, H, W]) };
  const result = await session.run(feeds);
  const d = result[session.outputNames[0]].data;
  if (d.length !== n) throw new Error('The model gave an answer of an unexpected size.');
  let lo = 0;
  let hi = 1;
  if (spec.normalizeOutput) {
    lo = Infinity; hi = -Infinity;
    for (let i = 0; i < n; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
  }
  const span = hi - lo || 1;
  const out = g.createImageData(W, H);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, Math.min(1, (d[i] - lo) / span));
    out.data[i * 4] = 255; out.data[i * 4 + 1] = 255; out.data[i * 4 + 2] = 255; out.data[i * 4 + 3] = Math.round(a * 255);
  }
  g.putImageData(out, 0, 0);
  return c.transferToImageBitmap();
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (!session || !comp || comp.id !== m.comp.id || comp.version !== m.comp.version) await boot(m.comp);
    const mask = await find(m.bitmap);
    self.postMessage({ id: m.id, ok: true, mask }, [mask]);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: (err && err.message) || String(err) });
  }
};
