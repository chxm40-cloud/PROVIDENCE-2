/* Converts a STEP file to triangle meshes off the main thread (occt-import-js, LGPL).
   The page passes the URLs of the bundled script and wasm, and the file bytes. */
let ready = null;
onmessage = async (ev) => {
  const { jsUrl, wasmUrl, buffer } = ev.data;
  try {
    if (!ready) {
      importScripts(jsUrl);
      ready = occtimportjs({ locateFile: () => wasmUrl });
    }
    const occt = await ready;
    const result = occt.ReadStepFile(new Uint8Array(buffer), { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 });
    postMessage(result);
  } catch (e) {
    postMessage({ success: false, error: String(e && e.message ? e.message : e) });
  }
};
