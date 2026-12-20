// Full screen photo viewer: swipe between photos, pinch / double tap to zoom,
// drag to look around. Every photo is downloaded at full resolution, with a
// progress bar until it has arrived.
(() => {
  "use strict";

  const viewer = document.getElementById("viewer");
  if (!viewer) return;

  // While the full resolution photo downloads, show the (already cached) small
  // version underneath the progress bar. Set to false for just a black screen.
  const SHOW_PREVIEW_WHILE_LOADING = true;

  const GAP = 24; // px between neighbouring photos while swiping
  const TAP_SLOP = 8; // px a finger may move and still count as a tap
  const DOUBLE_TAP_MS = 300;
  const PROGRESS_DELAY_MS = 150; // don't flash a bar for photos that load instantly
  const HINT_KEY = "viewerHintSeen";

  const stage = document.getElementById("stage");
  const closeLink = document.getElementById("close");
  const counter = document.getElementById("counter");
  const prevButton = document.getElementById("prev");
  const nextButton = document.getElementById("next");
  const hint = document.getElementById("hint");
  const infoToggle = document.getElementById("info-toggle");
  const info = document.getElementById("info");
  const backPath = viewer.dataset.back;
  const pathPrefix = viewer.dataset.prefix;

  const photos = Array.prototype.map.call(
    document.querySelectorAll("#photos li"),
    (li, i) => ({
      i,
      src: li.dataset.src,
      preview: li.dataset.preview,
      alt: li.dataset.alt,
      details: li.innerHTML, // caption, place, date and gear, escaped by the server
      status: "idle", // idle | loading | ready | error
      token: 0, // bumped whenever a load starts or is abandoned
      ctl: null, // AbortController of the running download
      blobUrl: null,
      img: null, // the decoded full resolution <img>
      nw: 0, // natural size of the full resolution photo
      nh: 0,
      progress: 0, // 0..1, or null when unknown
      progressTimer: 0,
      slide: null,
      pan: null,
      scale: 1,
      tx: 0,
      ty: 0,
    })
  );
  const count = photos.length;
  if (!count) return;

  let current = Math.min(Math.max(parseInt(viewer.dataset.start, 10) || 0, 0), count - 1);
  const startIndex = current;
  let vw = 0;
  let vh = 0;
  let dragX = 0; // how far the strip of photos is dragged sideways right now
  let usedGestures = false;

  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  function measure() {
    vw = viewer.clientWidth;
    vh = viewer.clientHeight;
  }

  // ---------------------------------------------------------------- layout

  // Where the photo sits on screen at scale 1 (object-fit: contain).
  function fitSize(p) {
    const ratio = p.nw / p.nh;
    const w = Math.min(vw, vh * ratio);
    return { w, h: w / ratio };
  }

  function maxScale(p) {
    const fit = fitSize(p);
    const dpr = window.devicePixelRatio || 1;
    // Far enough to see single pixels of the original.
    return clamp((2 * p.nw) / (dpr * fit.w), 4, 24);
  }

  // How far the photo may be moved at a scale before its edge enters the screen.
  function bounds(p, scale) {
    if (!p.nw) return { x: 0, y: 0 };
    const fit = fitSize(p);
    return {
      x: Math.max(0, (fit.w * scale - vw) / 2),
      y: Math.max(0, (fit.h * scale - vh) / 2),
    };
  }

  function clampPan(p) {
    const b = bounds(p, p.scale);
    p.tx = clamp(p.tx, -b.x, b.x);
    p.ty = clamp(p.ty, -b.y, b.y);
  }

  let renderQueued = false;
  let renderAnimate = false;

  // Batches updates to one per frame. A frame that asks for animation wins.
  function render(animate) {
    renderAnimate = renderAnimate || !!animate;
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      const animated = renderAnimate;
      renderAnimate = false;
      viewer.classList.toggle("zoomed", photos[current].scale > 1.01);
      for (const p of photos) {
        if (!p.slide) continue;
        const x = (p.i - current) * (vw + GAP) + dragX;
        p.slide.classList.toggle("animate", animated);
        p.slide.style.transform = "translate3d(" + x + "px,0,0)";
        p.pan.classList.toggle("animate", animated);
        p.pan.style.transform = "translate(" + p.tx + "px," + p.ty + "px) scale(" + p.scale + ")";
      }
    });
  }

  // Anything still animating jumps to where it is heading (our state already
  // holds the destination) so a new touch always starts from a known place.
  function settle() {
    for (const p of photos) {
      if (!p.slide) continue;
      p.slide.classList.remove("animate");
      p.pan.classList.remove("animate");
    }
    renderAnimate = false;
    for (const p of photos) {
      if (!p.slide) continue;
      p.slide.style.transform =
        "translate3d(" + ((p.i - current) * (vw + GAP) + dragX) + "px,0,0)";
      p.pan.style.transform = "translate(" + p.tx + "px," + p.ty + "px) scale(" + p.scale + ")";
    }
  }

  // --------------------------------------------------------------- loading

  function mount(p) {
    const slide = document.createElement("div");
    slide.className = "slide";
    const pan = document.createElement("div");
    pan.className = "pan";
    slide.appendChild(pan);

    if (SHOW_PREVIEW_WHILE_LOADING && p.preview && !p.img) {
      const preview = document.createElement("img");
      preview.className = "preview";
      preview.alt = p.alt;
      preview.draggable = false;
      preview.src = p.preview;
      pan.appendChild(preview);
    }

    const bar = document.createElement("div");
    bar.className = "progress";
    bar.appendChild(document.createElement("i"));
    slide.appendChild(bar);

    p.slide = slide;
    p.pan = pan;
    slide.style.transform = "translate3d(" + ((p.i - current) * (vw + GAP) + dragX) + "px,0,0)";
    stage.appendChild(slide);

    if (p.img) showFull(p);
    paintProgress(p);
    if (p.status === "error") showError(p);
  }

  function unmount(p) {
    release(p);
    if (p.slide) p.slide.remove();
    p.slide = null;
    p.pan = null;
  }

  // Throws away what was downloaded for a photo that is no longer near.
  function release(p) {
    p.token++;
    if (p.ctl) p.ctl.abort();
    p.ctl = null;
    clearTimeout(p.progressTimer);
    if (p.blobUrl) URL.revokeObjectURL(p.blobUrl);
    if (p.img) p.img.src = "";
    p.blobUrl = null;
    p.img = null;
    p.status = "idle";
    p.progress = 0;
    p.scale = 1;
    p.tx = 0;
    p.ty = 0;
  }

  function paintProgress(p) {
    if (!p.slide) return;
    const bar = p.slide.querySelector(".progress");
    const fill = bar.firstElementChild;
    bar.classList.toggle("indeterminate", p.status === "loading" && p.progress === null);
    fill.style.width = p.progress === null ? "" : Math.round(p.progress * 100) + "%";
    if (p.status !== "loading") bar.classList.remove("show");
  }

  function showFull(p) {
    if (!p.slide || !p.img) return;
    p.img.className = "full";
    p.img.alt = p.alt;
    p.img.draggable = false;
    p.pan.appendChild(p.img);
    // Take the small version away once the sharp one is on screen.
    requestAnimationFrame(() => {
      const preview = p.pan && p.pan.querySelector("img.preview");
      if (preview) preview.remove();
    });
  }

  function showError(p) {
    if (!p.slide || p.slide.querySelector(".error")) return;
    const box = document.createElement("div");
    box.className = "error";
    box.appendChild(document.createTextNode("Couldn\u2019t load the full photo"));
    box.appendChild(document.createElement("br"));
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      box.remove();
      p.status = "idle";
      pump();
    });
    box.appendChild(retry);
    p.slide.appendChild(box);
  }

  // Downloads the original while reporting progress. Needs the image host to
  // allow cross origin requests; if it doesn't, falls back to a plain <img>
  // load, which works but can only show an unspecific "loading" bar.
  async function download(p) {
    const token = ++p.token;
    p.status = "loading";
    p.progress = 0;
    p.img = null;
    clearTimeout(p.progressTimer);
    p.progressTimer = setTimeout(() => {
      if (p.slide && p.status === "loading") {
        p.slide.querySelector(".progress").classList.add("show");
      }
    }, PROGRESS_DELAY_MS);
    paintProgress(p);

    const stale = () => token !== p.token;
    let url = null;
    let img = null;

    try {
      try {
        p.ctl = new AbortController();
        const res = await fetch(p.src, { signal: p.ctl.signal, credentials: "omit" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const total = parseInt(res.headers.get("content-length"), 10) || 0;
        p.progress = total ? 0 : null;
        paintProgress(p);

        let blob;
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          const chunks = [];
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.length;
            if (total) {
              p.progress = Math.min(got / total, 1);
              paintProgress(p);
            }
          }
          blob = new Blob(chunks, { type: res.headers.get("content-type") || "image/jpeg" });
        } else {
          p.progress = null;
          paintProgress(p);
          blob = await res.blob();
        }
        if (stale()) return;
        url = URL.createObjectURL(blob);
      } catch (err) {
        if (stale()) return;
        if (!(err instanceof TypeError)) throw err;
        // Blocked or offline: let the browser load it the ordinary way.
        p.progress = null;
        paintProgress(p);
        url = p.src;
      }

      img = new Image();
      img.decoding = "async";
      img.src = url;
      await img.decode();
      if (stale()) {
        if (url !== p.src) URL.revokeObjectURL(url);
        return;
      }
    } catch (err) {
      if (stale()) return;
      if (url && url !== p.src) URL.revokeObjectURL(url);
      clearTimeout(p.progressTimer);
      p.status = "error";
      paintProgress(p);
      showError(p);
      pump();
      return;
    }

    clearTimeout(p.progressTimer);
    p.ctl = null;
    p.blobUrl = url !== p.src ? url : null;
    p.img = img;
    p.nw = img.naturalWidth;
    p.nh = img.naturalHeight;
    p.progress = 1;
    p.status = "ready";
    paintProgress(p);
    showFull(p);
    onReady(p);
    pump();
  }

  // The photo being looked at comes first; its neighbours follow once it is
  // here, so they never compete with it for bandwidth.
  function pump() {
    const here = photos[current];
    if (here.status === "idle") download(here);
    if (here.status !== "ready" && here.status !== "error") return;
    for (const i of [current + 1, current - 1]) {
      const p = photos[i];
      if (p && p.slide && p.status === "idle") download(p);
    }
  }

  // Keeps the photo and its two neighbours on hand and drops everything else.
  function syncWindow() {
    for (const p of photos) {
      const near = Math.abs(p.i - current) <= 1;
      if (near && !p.slide) mount(p);
      if (!near && p.slide) unmount(p);
    }
    pump();
  }

  // ------------------------------------------------------------ navigation

  function updateChrome() {
    counter.textContent = count > 1 ? current + 1 + " / " + count : "";
    counter.hidden = count < 2;
    info.innerHTML = photos[current].details;
    prevButton.hidden = current === 0;
    nextButton.hidden = current === count - 1;
    try {
      history.replaceState(null, "", pathPrefix + (current + 1));
    } catch (e) {
      // Not worth failing over.
    }
  }

  function goTo(i) {
    if (i < 0 || i >= count) {
      dragX = 0;
      render(true);
      return;
    }
    const left = photos[current];
    if (i !== current) {
      current = i;
      updateChrome();
      // A zoomed photo goes back to fitting the screen after it has slid away.
      setTimeout(() => {
        if (left.i !== current && (left.scale !== 1 || left.tx || left.ty)) {
          left.scale = 1;
          left.tx = 0;
          left.ty = 0;
          render(false);
        }
      }, 350);
    }
    dragX = 0;
    syncWindow();
    render(true);
  }

  function close() {
    // Land on the year grid next to the photo that was being looked at.
    location.replace(backPath + "#p" + current);
  }

  prevButton.addEventListener("click", () => {
    dismissHint();
    goTo(current - 1);
  });
  nextButton.addEventListener("click", () => {
    dismissHint();
    goTo(current + 1);
  });

  // With a mouse, hide the controls (and the cursor) once it has been still
  // for a moment, unless it is resting on one of them. Any move brings them back.
  const IDLE_MS = 2000;
  let idleTimer = 0;
  function wake(e) {
    if (e && e.pointerType && e.pointerType !== "mouse") return;
    viewer.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (viewer.querySelector("a:hover, button:hover")) {
        wake();
        return;
      }
      viewer.classList.add("idle");
    }, IDLE_MS);
  }
  if (window.matchMedia("(pointer: fine)").matches) {
    viewer.addEventListener("pointermove", wake);
    viewer.addEventListener("pointerdown", wake);
    wake();
  }

  // Browsers without overflow: clip can still scroll the viewer, for example
  // to bring a focused button into view. Keep it where it belongs.
  viewer.addEventListener("scroll", () => {
    viewer.scrollLeft = 0;
    viewer.scrollTop = 0;
  });

  // The details show unless they've been turned off, and the choice is remembered.
  const INFO_KEY = "viewerShowInfo";
  function setInfo(show) {
    info.hidden = !show;
    infoToggle.setAttribute("aria-pressed", String(show));
    infoToggle.setAttribute("aria-label", show ? "Hide photo details" : "Show photo details");
    try {
      localStorage.setItem(INFO_KEY, show ? "1" : "0");
    } catch (e) {
      // Private browsing: it just won't be remembered.
    }
  }
  infoToggle.addEventListener("click", () => {
    dismissHint();
    setInfo(info.hidden);
  });
  let showInfo = true;
  try {
    showInfo = localStorage.getItem(INFO_KEY) !== "0";
  } catch (e) {
    // Private browsing: show them.
  }
  info.hidden = !showInfo;
  infoToggle.setAttribute("aria-pressed", String(showInfo));
  infoToggle.setAttribute("aria-label", showInfo ? "Hide photo details" : "Show photo details");

  closeLink.addEventListener("click", (e) => {
    e.preventDefault();
    close();
  });

  // ------------------------------------------------------------------ zoom

  function canZoom(p) {
    return p.status === "ready";
  }

  // Zooms so the point under (px, py) stays where it is.
  function zoomAt(p, px, py, scale, animate) {
    const s = clamp(scale, 1, maxScale(p));
    const cx = px - vw / 2;
    const cy = py - vh / 2;
    const qx = (cx - p.tx) / p.scale;
    const qy = (cy - p.ty) / p.scale;
    p.scale = s;
    p.tx = cx - s * qx;
    p.ty = cy - s * qy;
    clampPan(p);
    render(animate);
  }

  function resetZoom(p) {
    p.scale = 1;
    p.tx = 0;
    p.ty = 0;
    render(true);
  }

  // Zooms in on (px, py), or back out to fit if already zoomed. A double tap
  // fills the screen; a mouse click goes to full size, one pixel of the photo
  // per pixel of the page, like a browser showing an image on its own.
  function toggleZoom(px, py, fullSize) {
    const p = photos[current];
    if (!canZoom(p)) return;
    usedGestures = true;
    if (p.scale > 1.01) {
      resetZoom(p);
      return;
    }
    const fit = fitSize(p);
    const fill = Math.max(vw / fit.w, vh / fit.h);
    const natural = p.nw / fit.w;
    const target = fullSize && natural > 1.05 ? natural : clamp(fill, 2, maxScale(p));
    zoomAt(p, px, py, target, true);
  }

  // Cmd/Ctrl + and - zoom in steps around the middle of the screen, and 0 fits.
  function stepZoom(factor) {
    const p = photos[current];
    if (!canZoom(p)) return;
    usedGestures = true;
    dismissHint();
    const s = p.scale * factor;
    if (s < 1.01) {
      resetZoom(p);
      return;
    }
    zoomAt(p, vw / 2, vh / 2, s, true);
  }

  // --------------------------------------------------------------- gesture

  const pointers = new Map(); // pointerId -> {x, y}
  let gesture = null;
  let lastTap = null;
  let tapTimer = 0;

  function twoPointers() {
    const it = pointers.values();
    return [it.next().value, it.next().value];
  }

  function startPan(pt) {
    const p = photos[current];
    gesture = {
      kind: "pan",
      sx: pt.x,
      sy: pt.y,
      tx0: p.tx,
      ty0: p.ty,
      moved: false,
      samples: [{ t: performance.now(), x: pt.x }],
    };
  }

  function startPinch() {
    const p = photos[current];
    const [a, b] = twoPointers();
    dragX = 0;
    gesture = {
      kind: "pinch",
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx0: (a.x + b.x) / 2,
      my0: (a.y + b.y) / 2,
      s0: p.scale,
      tx0: p.tx,
      ty0: p.ty,
      moved: true,
    };
    usedGestures = true;
    render(false);
  }

  viewer.addEventListener("pointerdown", (e) => {
    if (e.target.closest("a, button")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dismissHint();
    settle();
    if (pointers.size >= 2) return;
    try {
      viewer.setPointerCapture(e.pointerId);
    } catch (err) {
      // Not fatal.
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      startPan(pointers.get(e.pointerId));
    } else if (canZoom(photos[current])) {
      startPinch();
    } else {
      gesture = { kind: "none", moved: true };
      dragX = 0;
      render(true);
    }
  });

  viewer.addEventListener("pointermove", (e) => {
    const pt = pointers.get(e.pointerId);
    if (!pt || !gesture) return;
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = photos[current];

    if (gesture.kind === "pinch") {
      const [a, b] = twoPointers();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // Below 1 is allowed while the fingers are down; it springs back after.
      const s = clamp((gesture.s0 * d) / gesture.d0, 0.6, maxScale(p));
      const qx = (gesture.mx0 - vw / 2 - gesture.tx0) / gesture.s0;
      const qy = (gesture.my0 - vh / 2 - gesture.ty0) / gesture.s0;
      p.scale = s;
      p.tx = mx - vw / 2 - s * qx;
      p.ty = my - vh / 2 - s * qy;
      clampPan(p);
      render(false);
      return;
    }

    if (gesture.kind !== "pan") return;
    const dx = pt.x - gesture.sx;
    const dy = pt.y - gesture.sy;
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < TAP_SLOP) return;
      gesture.moved = true;
      usedGestures = true;
    }

    // A zoomed photo moves with the finger until its edge, then the strip of
    // photos takes over: the same drag pans, and at the edge, pages.
    const b = bounds(p, p.scale);
    const wantX = gesture.tx0 + dx;
    p.tx = clamp(wantX, -b.x, b.x);
    p.ty = clamp(gesture.ty0 + dy, -b.y, b.y);
    dragX = wantX - p.tx;
    if ((current === 0 && dragX > 0) || (current === count - 1 && dragX < 0)) dragX *= 0.3;

    const now = performance.now();
    gesture.samples.push({ t: now, x: pt.x });
    while (gesture.samples.length > 2 && now - gesture.samples[0].t > 120) gesture.samples.shift();
    render(false);
  });

  function endPointer(e, cancelled) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    const g = gesture;
    const p = photos[current];

    if (g && g.kind === "pinch") {
      if (pointers.size === 1) {
        // One finger left: carry on panning from where it is.
        startPan(pointers.values().next().value);
        gesture.moved = true;
      } else {
        gesture = null;
      }
      if (p.scale < 1.01) {
        p.scale = 1;
        p.tx = 0;
        p.ty = 0;
      } else {
        clampPan(p);
      }
      render(true);
      return;
    }

    if (pointers.size > 0) return;
    gesture = null;
    if (!g || g.kind === "none") return;

    if (!g.moved) {
      if (!cancelled) onTap(e.clientX, e.clientY, e.pointerType);
      return;
    }

    // Decide whether the strip of photos has been moved far or fast enough.
    const first = g.samples[0];
    const last = g.samples[g.samples.length - 1];
    const dt = last.t - first.t;
    const velocity = dt > 0 ? (last.x - first.x) / dt : 0; // px per ms
    let target = current;
    if (!cancelled) {
      if (dragX < 0 && (dragX < -vw * 0.18 || velocity < -0.35)) target = current + 1;
      if (dragX > 0 && (dragX > vw * 0.18 || velocity > 0.35)) target = current - 1;
    }
    goTo(clamp(target, 0, count - 1));
  }

  viewer.addEventListener("pointerup", (e) => endPointer(e, false));
  viewer.addEventListener("pointercancel", (e) => endPointer(e, true));

  function onTap(x, y, pointerType) {
    // With a mouse, one click zooms to full size and the next zooms back out.
    if (pointerType === "mouse") {
      toggleZoom(x, y, true);
      return;
    }
    const now = performance.now();
    if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
      clearTimeout(tapTimer);
      lastTap = null;
      toggleZoom(x, y);
      return;
    }
    lastTap = { t: now, x, y };
    // A single tap shows or hides the buttons, once it can't be a double tap.
    tapTimer = setTimeout(() => {
      lastTap = null;
      viewer.classList.toggle("chrome-hidden");
    }, DOUBLE_TAP_MS);
  }

  // Trackpad pinch (reported as ctrl + wheel) zooms; plain scrolling looks around.
  viewer.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const p = photos[current];
      if (!canZoom(p)) return;
      if (e.ctrlKey) {
        usedGestures = true;
        dismissHint();
        zoomAt(p, e.clientX, e.clientY, p.scale * Math.exp(-e.deltaY * 0.01), false);
      } else if (p.scale > 1) {
        p.tx -= e.deltaX;
        p.ty -= e.deltaY;
        clampPan(p);
        render(false);
      }
    },
    { passive: false }
  );

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      // The browser's own zoom shortcuts zoom the photo instead of the page.
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        stepZoom(1.5);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        stepZoom(1 / 1.5);
      } else if (e.key === "0") {
        e.preventDefault();
        const p = photos[current];
        if (canZoom(p)) resetZoom(p);
      }
      return;
    }
    if (e.altKey) return;
    if (e.key === "ArrowRight") {
      usedGestures = true;
      dismissHint();
      goTo(current + 1);
    } else if (e.key === "ArrowLeft") {
      usedGestures = true;
      dismissHint();
      goTo(current - 1);
    } else if (e.key === "i") {
      setInfo(info.hidden);
    } else if (e.key === "Escape") {
      // Without this the browser also treats Escape as "stop loading", which
      // can cancel the navigation back to the grid before it gets there.
      e.preventDefault();
      close();
    }
  });

  // Safari reports its own pinch gesture as well; we handle pinching ourselves.
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  window.addEventListener("resize", () => {
    measure();
    for (const p of photos) {
      if (p.status === "ready") clampPan(p);
    }
    settle();
    render(false);
  });

  // ------------------------------------------------------------------ hint

  let hintTimer = 0;

  function hintSeen() {
    try {
      return localStorage.getItem(HINT_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function dismissHint() {
    clearTimeout(hintTimer);
    if (hint.hidden) return;
    hint.classList.remove("show");
    setTimeout(() => {
      hint.hidden = true;
    }, 450);
  }

  // Shown once ever, the first time the photo you opened has fully loaded.
  let hintDone = false;
  function onReady(p) {
    if (hintDone || p.i !== startIndex || usedGestures || hintSeen()) return;
    hintDone = true;
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch (e) {
      // Private browsing: it will just show again next time.
    }
    if (!window.matchMedia("(pointer: coarse)").matches) {
      document.getElementById("hint-zoom").textContent = "Click or scroll to zoom";
      document.getElementById("hint-swipe").textContent = "Drag or use arrow keys for the next photo";
    }
    hint.hidden = false;
    requestAnimationFrame(() => hint.classList.add("show"));
    hintTimer = setTimeout(dismissHint, 4000);
  }

  // ------------------------------------------------------------------ init

  measure();
  updateChrome();
  syncWindow();
  settle();
})();
