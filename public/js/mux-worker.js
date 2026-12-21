let ff;

async function load() {
  if (ff) return ff;
  const { default: create } = await import("/ffmpeg/ffmpeg-core.js");
  const hint = btoa(JSON.stringify({ wasmURL: "/ffmpeg/ffmpeg-core.wasm", workerURL: "" }));
  ff = await create({ mainScriptUrlOrBlob: `/ffmpeg/ffmpeg-core.js#${hint}` });
  ff.setLogger(() => {});
  ff.setProgress(({ progress }) => self.postMessage({ type: "progress", progress }));
  try {
    ff.FS.mkdir("/fonts");
    const font = await fetch("/fonts/Montserrat-SemiBold.ttf");
    if (font.ok) ff.FS.writeFile("/fonts/Montserrat-SemiBold.ttf", new Uint8Array(await font.arrayBuffer()));
  } catch {}
  return ff;
}

function exec(f, args, output) {
  const code = f.exec(...args);
  f.reset();
  return code === 0 ? f.FS.readFile(output) : null;
}

self.onmessage = async ({ data }) => {
  const names = Object.keys(data.files);
  let f;
  try {
    self.postMessage({ type: "stage", text: "Loading the video tools" });
    f = await load();
    for (const name of names) f.FS.writeFile(name, data.files[name]);
    self.postMessage({ type: "stage", text: "Building the video" });
    let out = exec(f, data.args, data.output);
    let converted = false;
    if (!out && data.fallback) {
      self.postMessage({ type: "stage", text: "Converting the video" });
      out = exec(f, data.fallback.args, data.fallback.output);
      converted = true;
    }
    if (!out) throw new Error("this file's format isn't supported");
    self.postMessage({ type: "done", data: out, converted }, [out.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.message || err) });
  } finally {
    for (const name of [...names, data.output, data.fallback?.output]) {
      try { if (name) f?.FS.unlink(name); } catch {}
    }
  }
};
