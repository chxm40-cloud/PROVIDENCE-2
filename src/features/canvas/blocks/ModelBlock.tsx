/**
 * 3D model viewer: STL, 3MF and STEP. Drag to orbit, right-drag to pan, wheel to zoom,
 * double-click to reset the view. STEP is converted to triangles by OpenCascade
 * (occt-import-js, WebAssembly) in a worker, so a big assembly doesn't freeze the app.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { Box, Grid3x3, Orbit, RotateCcw, Upload } from "lucide-react";
import occtJsUrl from "occt-import-js/dist/occt-import-js.js?url";
import occtWasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import { assetUrl, saveAsset } from "@/lib/records";
import { uuidv7 } from "@/lib/ids";
import { useCanvas, type Block } from "../store";

interface Data {
  src?: string;
  name?: string;
  /** Turn slowly around the model (nice on a kiosk screen). */
  orbit?: boolean;
}

const ACCEPT = ".stl,.3mf,.step,.stp";
const kindOf = (name = "") => {
  const ext = name.toLowerCase().split(".").pop();
  return ext === "stp" || ext === "step" ? "step" : ext === "3mf" ? "3mf" : ext === "stl" ? "stl" : null;
};

interface OcctMesh {
  color?: [number, number, number];
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
}

function readStep(buffer: ArrayBuffer): Promise<OcctMesh[]> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("occt-worker.js", document.baseURI));
    w.onmessage = (e) => {
      w.terminate();
      if (e.data?.success) resolve(e.data.meshes as OcctMesh[]);
      else reject(new Error(e.data?.error ?? "This STEP file could not be read."));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || "The STEP converter failed to start."));
    };
    const abs = (u: string) => new URL(u, document.baseURI).href;
    w.postMessage({ jsUrl: abs(occtJsUrl), wasmUrl: abs(occtWasmUrl), buffer }, [buffer]);
  });
}

async function loadModel(src: string, name: string, color: THREE.Color): Promise<THREE.Object3D> {
  const buffer = await (await fetch(assetUrl(src))).arrayBuffer();
  const kind = kindOf(name);
  const material = () => new THREE.MeshStandardMaterial({ color, metalness: 0.15, roughness: 0.6, side: THREE.DoubleSide });
  if (kind === "stl") {
    const geo = new STLLoader().parse(buffer);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material());
    // STL from CAD and slicers is Z-up; three is Y-up.
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
  if (kind === "3mf") {
    const group = new ThreeMFLoader().parse(buffer);
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m.material as THREE.MeshStandardMaterial)?.color) m.material = material();
    });
    // 3MF is Z-up like most CAD; turn it to three's Y-up.
    group.rotation.x = -Math.PI / 2;
    return group;
  }
  if (kind === "step") {
    const group = new THREE.Group();
    for (const m of await readStep(buffer)) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
      if (m.attributes.normal) geo.setAttribute("normal", new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
      else geo.computeVertexNormals();
      geo.setIndex(new THREE.Uint32BufferAttribute(Uint32Array.from(m.index.array), 1));
      const mat = material();
      if (m.color) mat.color.setRGB(m.color[0], m.color[1], m.color[2], THREE.SRGBColorSpace);
      group.add(new THREE.Mesh(geo, mat));
    }
    group.rotation.x = -Math.PI / 2;
    return group;
  }
  throw new Error("Use an STL, 3MF or STEP file.");
}

export function ModelBlock({ block }: { block: Block<Data> }) {
  const setData = useCanvas((s) => s.setData);
  const host = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const api = useRef<{ reset: () => void; wire: (on: boolean) => void; orbit: (on: boolean) => void } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [error, setError] = useState("");
  const [wire, setWire] = useState(false);
  const [stats, setStats] = useState("");
  const { src, name, orbit } = block.data;
  const orbitRef = useRef(!!orbit);
  orbitRef.current = !!orbit;

  useEffect(() => {
    const el = host.current;
    if (!el || !src) return;
    let disposed = false;
    const css = getComputedStyle(el);
    const accent = new THREE.Color(css.getPropertyValue("--text-muted").trim() || "#9a937f");
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1e6);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    const render = () => {
      sun.position.copy(camera.position);
      renderer.render(scene, camera);
    };
    controls.addEventListener("change", render);
    const size = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);

    let model: THREE.Object3D | null = null;
    const fit = () => {
      if (!model) return;
      const box = new THREE.Box3().setFromObject(model);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const r = sphere.radius || 1;
      const dist = r / Math.sin((camera.fov * Math.PI) / 360);
      camera.near = dist / 1000;
      camera.far = dist * 100;
      camera.position.copy(sphere.center).add(new THREE.Vector3(1, 0.8, 1.2).normalize().multiplyScalar(dist * 1.05));
      controls.target.copy(sphere.center);
      camera.updateProjectionMatrix();
      controls.update();
      render();
    };
    // Orbit: turn the camera around the model, about one turn every 40 s. Dragging still
    // works; the turn carries on from wherever the user leaves the view.
    let raf = 0;
    let last = 0;
    const spin = (t: number) => {
      const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
      last = t;
      controls.update(dt);
      raf = requestAnimationFrame(spin);
    };
    const setOrbit = (on: boolean) => {
      controls.autoRotate = on;
      controls.autoRotateSpeed = 1.5;
      cancelAnimationFrame(raf);
      last = 0;
      if (on) raf = requestAnimationFrame(spin);
    };
    setOrbit(orbitRef.current);
    api.current = {
      orbit: setOrbit,
      reset: fit,
      wire: (on) => {
        model?.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          if (m && "wireframe" in m) m.wireframe = on;
        });
        render();
      },
    };

    setState("loading");
    loadModel(src, name ?? "", accent)
      .then((obj) => {
        if (disposed) return;
        model = obj;
        scene.add(obj);
        let tris = 0;
        obj.traverse((o) => {
          const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
          if (g) tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
        });
        const box = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
        const r = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));
        setStats(`${r(box.x)} × ${r(box.z)} × ${r(box.y)} mm · ${Math.round(tris).toLocaleString()} triangles`);
        fit();
        setState("ok");
      })
      .catch((e) => {
        if (disposed) return;
        setError(String(e?.message ?? e));
        setState("error");
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose?.();
      });
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
  }, [src, name]);

  // Follows the setting when another window (or undo) changes it.
  useEffect(() => api.current?.orbit(!!orbit), [orbit]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!kindOf(f.name)) {
      setError("Use an STL, 3MF or STEP file.");
      setState("error");
      return;
    }
    setData(block.id, { src: await saveAsset(f, uuidv7()), name: f.name });
  };

  return (
    <div
      className="model-block"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        pick(e.dataTransfer.files[0]);
      }}
    >
      <input ref={file} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
      {!src ? (
        <button className="model-empty" onClick={() => file.current?.click()}>
          <Box size={22} />
          <span>Choose or drop a 3D model</span>
          <span className="mono muted">STL · 3MF · STEP</span>
        </button>
      ) : (
        <>
          <div ref={host} className="model-view" onDoubleClick={() => api.current?.reset()} />
          {state === "loading" && <div className="model-note mono">{kindOf(name) === "step" ? "Converting STEP…" : "Loading…"}</div>}
          {state === "error" && <div className="model-note mono err">{error}</div>}
          <div className="model-bar">
            <span className="model-name" title={name}>
              {name}
              {stats && <span className="mono muted"> · {stats}</span>}
            </span>
            <button
              className={`icon-btn tiny ${wire ? "on" : ""}`}
              title="Wireframe"
              onClick={() => {
                setWire(!wire);
                api.current?.wire(!wire);
              }}
            >
              <Grid3x3 size={12} />
            </button>
            <button
              className={`icon-btn tiny ${orbit ? "on" : ""}`}
              title={orbit ? "Stop orbiting" : "Orbit: turn slowly around the model"}
              onClick={() => {
                setData(block.id, { orbit: !orbit || undefined });
                api.current?.orbit(!orbit);
              }}
            >
              <Orbit size={12} />
            </button>
            <button className="icon-btn tiny" title="Reset view (double-click)" onClick={() => api.current?.reset()}>
              <RotateCcw size={12} />
            </button>
            <button className="icon-btn tiny" title="Load another file" onClick={() => file.current?.click()}>
              <Upload size={12} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
