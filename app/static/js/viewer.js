(() => {
  "use strict";

  const viewer = document.getElementById("viewer");
  if (!viewer) return;

  // Show the cached preview while the original downloads.
  const SHOW_PREVIEW_WHILE_LOADING = true;

  const GAP = 24;
  const TAP_SLOP = 8;
  const PROGRESS_DELAY_MS = 150;
  // Loaded photos this far from the current one stay in memory, so swiping back doesn't refetch.
  const KEEP_LOADED = 2;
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
      page: li.dataset.page,
      alt: li.dataset.alt,
      details: li.innerHTML, // escaped by the server
      status: "idle",
      token: 0, // bumped to abandon a load
      ctl: null,
      blobUrl: null,
      img: null,
      nw: 0,
      nh: 0,
      progress: 0, // 0..1, or null if unknown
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
  let dragX = 0;
  let dismissX = 0;
  let dismissY = 0;
  let usedGestures = false;

  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  function measure() {
    vw = viewer.clientWidth;
    vh = viewer.clientHeight;
  }

  function fitSize(p) {
    const ratio = p.nw / p.nh;
    // Small photos aren't scaled up.
    const w = Math.min(vw, vh * ratio, p.nw);
    return { w, h: w / ratio };
  }

  function maxScale(p) {
    const fit = fitSize(p);
    const dpr = window.devicePixelRatio || 1;
    return clamp((2 * p.nw) / (dpr * fit.w), 4, 24);
  }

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

  function render(animate) {
    renderAnimate = renderAnimate || !!animate;
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      const animated = renderAnimate;
      renderAnimate = false;
      const here = photos[current];
      viewer.classList.toggle("zoomed", here.scale > 1.01);
      viewer.classList.toggle("no-zoom", here.scale <= 1.01 && !(canZoom(here) && realSize(here, "mouse") > 1.05));
      const pull = clamp(dismissY / vh, 0, 1);
      viewer.classList.toggle("dismissing", pull > 0);
      viewer.style.transition = animated ? "background-color 0.3s" : "none";
      // Fades toward the grid page's background.
      const c = Math.round(44 * Math.min(pull * 2, 1));
      viewer.style.backgroundColor = "rgb(" + c + "," + c + "," + c + ")";
      for (const p of photos) {
        if (!p.slide) continue;
        let x = (p.i - current) * (vw + GAP) + dragX;
        let y = 0;
        let s = 1;
        if (p.i === current) {
          x += dismissX;
          y = dismissY;
          s = 1 - pull * 0.4;
        }
        p.slide.classList.toggle("animate", animated);
        p.slide.style.transform = "translate3d(" + x + "px," + y + "px,0) scale(" + s + ")";
        p.pan.classList.toggle("animate", animated);
        p.pan.style.transform = "translate(" + p.tx + "px," + p.ty + "px) scale(" + p.scale + ")";
      }
    });
  }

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
    if (p.status !== "ready") release(p);
    p.scale = 1;
    p.tx = 0;
    p.ty = 0;
    if (p.slide) p.slide.remove();
    p.slide = null;
    p.pan = null;
  }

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

  // Progress needs CORS on the image host; without it, falls back to a plain <img>.
  let fetchBlocked = false;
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
        if (fetchBlocked) throw new TypeError("blocked");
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
        // Blocked by CORS, or offline. Don't pay for a failed request on every photo.
        fetchBlocked = true;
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
    render(false);
    pump();
  }

  function pump() {
    const here = photos[current];
    if (here.status === "idle") download(here);
    if (here.status !== "ready" && here.status !== "error") return;
    for (const i of [current + 1, current - 1]) {
      const p = photos[i];
      if (p && p.slide && p.status === "idle") download(p);
    }
  }

  function syncWindow() {
    for (const p of photos) {
      const dist = Math.abs(p.i - current);
      if (dist <= 1 && !p.slide) mount(p);
      if (dist > 1 && p.slide) unmount(p);
      if (dist > KEEP_LOADED && p.img) release(p);
    }
    pump();
  }

  function updateChrome() {
    counter.textContent = count > 1 ? current + 1 + " / " + count : "";
    counter.hidden = count < 2;
    info.innerHTML = photos[current].details;
    prevButton.hidden = current === 0;
    nextButton.hidden = current === count - 1;
    try {
      history.replaceState(null, "", pathPrefix + (current + 1));
    } catch (e) {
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

  let idleTimer = 0;
  function wake(e) {
    const touch = e && e.pointerType && e.pointerType !== "mouse";
    if (e && e.type === "pointermove" && touch) return;
    viewer.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(
      () => {
        if (!touch && viewer.querySelector("a:hover, button:hover")) {
          wake();
          return;
        }
        viewer.classList.add("idle");
      },
      touch ? 1500 : 2000
    );
  }
  viewer.addEventListener("pointermove", wake);
  viewer.addEventListener("pointerdown", wake);
  wake();

  // Fallback for browsers without overflow: clip.
  viewer.addEventListener("scroll", () => {
    viewer.scrollLeft = 0;
    viewer.scrollTop = 0;
  });

  const INFO_KEY = "viewerShowInfo";
  function setInfo(show) {
    info.hidden = !show;
    viewer.classList.toggle("no-info", !show);
    infoToggle.setAttribute("aria-pressed", String(show));
    infoToggle.setAttribute("aria-label", show ? "Hide photo details" : "Show photo details");
    try {
      localStorage.setItem(INFO_KEY, show ? "1" : "0");
    } catch (e) {
    }
  }
  info.addEventListener("click", () => setInfo(false));
  infoToggle.addEventListener("click", () => {
    dismissHint();
    setInfo(info.hidden);
  });
  let showInfo = true;
  try {
    showInfo = localStorage.getItem(INFO_KEY) !== "0";
  } catch (e) {
  }
  info.hidden = !showInfo;
  viewer.classList.toggle("no-info", !showInfo);
  infoToggle.setAttribute("aria-pressed", String(showInfo));
  infoToggle.setAttribute("aria-label", showInfo ? "Hide photo details" : "Show photo details");

  closeLink.addEventListener("click", (e) => {
    e.preventDefault();
    close();
  });

  function canZoom(p) {
    return p.status === "ready";
  }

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

  // Real size is one photo pixel per CSS pixel with a mouse, per device pixel on touch.
  function realSize(p, pointerType) {
    const dpr = pointerType === "mouse" ? 1 : window.devicePixelRatio || 1;
    return p.nw / (dpr * fitSize(p).w);
  }

  function toggleZoom(px, py, pointerType) {
    const p = photos[current];
    if (!canZoom(p)) return;
    usedGestures = true;
    if (p.scale > 1.01) {
      resetZoom(p);
      return;
    }
    const target = realSize(p, pointerType);
    if (target > 1.05) zoomAt(p, px, py, target, true);
  }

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

  const pointers = new Map();
  let gesture = null;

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
      zoomed: p.scale > 1.01,
      moved: false,
      samples: [{ t: performance.now(), x: pt.x, y: pt.y }],
    };
  }

  function startPinch() {
    const p = photos[current];
    const [a, b] = twoPointers();
    dragX = 0;
    dismissX = 0;
    dismissY = 0;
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
    if (e.target.closest("a, button, #info p")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dismissHint();
    measure();
    settle();
    // A first finger means none are down, so anything left is a lift we never heard about.
    if (e.isPrimary && pointers.size) {
      pointers.clear();
      gesture = null;
      dismissX = 0;
      dismissY = 0;
    }
    if (pointers.size >= 2) return;
    try {
      viewer.setPointerCapture(e.pointerId);
    } catch (err) {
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
      // Below 1 is allowed mid-pinch; it springs back on release.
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
      gesture.dismiss = !gesture.zoomed && dy > Math.abs(dx);
    }

    const now = performance.now();
    gesture.samples.push({ t: now, x: pt.x, y: pt.y });
    while (gesture.samples.length > 2 && now - gesture.samples[0].t > 120) gesture.samples.shift();

    if (gesture.dismiss) {
      dismissX = dx;
      dismissY = Math.max(dy, 0);
      render(false);
      return;
    }

    const b = bounds(p, p.scale);
    const wantX = gesture.tx0 + dx;
    p.tx = clamp(wantX, -b.x, b.x);
    p.ty = clamp(gesture.ty0 + dy, -b.y, b.y);
    dragX = gesture.zoomed ? 0 : wantX - p.tx;
    if ((current === 0 && dragX > 0) || (current === count - 1 && dragX < 0)) dragX *= 0.3;
    render(false);
  });

  function endPointer(e, cancelled) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    const g = gesture;
    const p = photos[current];

    if (g && g.kind === "pinch") {
      if (pointers.size === 1) {
        startPan(pointers.values().next().value);
        gesture.moved = true;
        // The finger left over from a pinch only pans; it never swipes or closes.
        gesture.zoomed = true;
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

    const first = g.samples[0];
    const last = g.samples[g.samples.length - 1];
    const dt = last.t - first.t;
    const velocity = dt > 0 ? (last.x - first.x) / dt : 0;

    if (g.dismiss) {
      const vy = dt > 0 ? (last.y - first.y) / dt : 0;
      if (!cancelled && (dismissY > vh * 0.15 || vy > 0.5)) {
        close();
        return;
      }
      dismissX = 0;
      dismissY = 0;
      render(true);
      return;
    }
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
    toggleZoom(x, y, pointerType);
  }

  // Trackpad pinch arrives as ctrl + wheel.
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

  let lastKey = "";
  let lastKeyAt = 0;
  document.addEventListener("keydown", (e) => {
    const prevKey = lastKey;
    const prevKeyAt = lastKeyAt;
    lastKey = e.key;
    lastKeyAt = e.timeStamp;
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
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
    const here = photos[current];
    const arrows = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (here.scale > 1.01 && arrows[e.key]) {
      e.preventDefault();
      const [x, y] = arrows[e.key];
      here.tx += x * vw * 0.2;
      here.ty += y * vh * 0.2;
      clampPan(here);
      render(true);
      return;
    }
    if (e.key === "ArrowRight") {
      usedGestures = true;
      dismissHint();
      goTo(current + 1);
    } else if (e.key === "ArrowLeft") {
      usedGestures = true;
      dismissHint();
      goTo(current - 1);
    } else if (e.key === "g" && prevKey === "o" && e.timeStamp - prevKeyAt < 1000) {
      window.open(photos[current].page, "_blank", "noopener");
    } else if (e.key === "z") {
      dismissHint();
      toggleZoom(vw / 2, vh / 2, "mouse");
    } else if (e.key === "i") {
      setInfo(info.hidden);
    } else if (e.key === "Escape") {
      // Otherwise the browser also "stops loading", cancelling the navigation.
      e.preventDefault();
      close();
    }
  });

  // Safari's own pinch gesture.
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  // Mobile toolbars resize the viewer without always firing a window resize.
  new ResizeObserver(() => {
    if (viewer.clientWidth === vw && viewer.clientHeight === vh) return;
    measure();
    for (const p of photos) {
      if (p.status === "ready") clampPan(p);
    }
    settle();
    render(false);
  }).observe(viewer);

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

  let hintDone = false;
  function onReady(p) {
    if (hintDone || p.i !== startIndex || usedGestures || hintSeen()) return;
    hintDone = true;
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch (e) {
    }
    if (!window.matchMedia("(pointer: coarse)").matches) {
      document.getElementById("hint-zoom").textContent = "Click or scroll to zoom";
      document.getElementById("hint-swipe").textContent = "Drag or use arrow keys for the next photo";
    }
    hint.hidden = false;
    requestAnimationFrame(() => hint.classList.add("show"));
    hintTimer = setTimeout(dismissHint, 4000);
  }

  measure();
  updateChrome();
  syncWindow();
  settle();
})();
