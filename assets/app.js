(async function () {
  const $ = (s) => document.querySelector(s);
  const get = (u, d) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : d)).catch(() => d);
  const [cfg, posts, profile] = await Promise.all([get("config.json", {}), get("data/posts.json", []), get("data/profile.json", {})]);
  const site = cfg.site || {};

  if (site.name) document.querySelectorAll("#brand-name,.foot-name").forEach((e) => (e.textContent = site.name));
  if (site.name) document.title = site.name;
  if (site.tagline) { $("#tagline").textContent = site.tagline; $("#tagline").hidden = false; }
  if (site.instagram) $("#ig-link").href = site.instagram;
  if (site.facebook) $("#fb-link").href = site.facebook;
  if (site.tiktok) document.querySelectorAll("#tt-link,.tt-foot").forEach((e) => (e.href = site.tiktok));
  $("#year").textContent = new Date().getFullYear();
  if (profile.synced_at) $("#synced").textContent = "Synced from Instagram " + new Date(profile.synced_at).toLocaleDateString();

  const hidden = new Set(cfg.hidden_ids || []);
  const forced = new Set(cfg.force_show_ids || []);
  const overrides = cfg.category_overrides || {};
  const byTag = cfg.filter_by === "caption_tag";
  const captionTag = (c) => ((c || "").split(/\n\s*\n/)[0].split("\n")[0].replace(/#\S+/g, "").trim()).slice(0, 60);
  const visible = posts
    .filter((p) => forced.has(p.id) || (p.show !== false && !hidden.has(p.id)))
    .map((p) => ({ ...p, category: overrides[p.id] || (byTag && captionTag(p.caption)) || p.category || "Other" }))
    .filter((p) => p.items && p.items.some((i) => i.src || i.poster));

  if (!visible.length) { $("#empty").hidden = false; return; }

  const covers = visible.flatMap((p) => p.items.filter((i) => i.type === "image" && i.src).slice(0, 1).map((i) => i.src)).slice(0, 6);
  const bg = $("#hero-bg");
  covers.forEach((src, k) => { const im = new Image(); im.src = src; im.alt = ""; if (!k) im.onload = () => im.classList.add("on"); bg.appendChild(im); });
  const slides = bg.querySelectorAll("img");
  let si = 0;
  if (slides.length > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches)
    setInterval(() => { slides[si].classList.remove("on"); si = (si + 1) % slides.length; slides[si].classList.add("on"); }, 7000);

  const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }), { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }) : null;

  const order = byTag ? [] : cfg.categories || [];
  const counts = {};
  visible.forEach((p) => (counts[p.category] = (counts[p.category] || 0) + 1));
  const cats = ["All", ...order.filter((c) => counts[c]), ...Object.keys(counts).filter((c) => !order.includes(c))];
  let current = "All", list = visible;

  const filters = $("#filters");
  cats.forEach((c) => {
    const b = document.createElement("button");
    b.innerHTML = `${c}<span class="count">${c === "All" ? visible.length : counts[c]}</span>`;
    b.onclick = () => { current = c; render(); };
    b.dataset.cat = c;
    filters.appendChild(b);
  });

  const esc = (s) => (s || "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const cover = (p) => { const i = p.items[0]; return i.type === "video" ? i.poster || i.src : i.src; };

  function render() {
    filters.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.cat === current));
    list = current === "All" ? visible : visible.filter((p) => p.category === current);
    $("#grid").innerHTML = list.map((p, idx) => {
      const badge = p.items.length > 1 ? `<span class="badge">1/${p.items.length}</span>` : p.items[0].type === "video" ? `<span class="badge">&#9654; Film</span>` : "";
      return `<button class="card" data-i="${idx}"><img loading="lazy" src="${cover(p)}" alt="${esc(p.alt || p.title)}">${badge}
        <div class="overlay">${p.category !== p.title ? `<div class="cat">${esc(p.category)}</div>` : ""}<div class="title">${esc(p.title)}</div></div></button>`;
    }).join("");
    const grid = $("#grid");
    grid.classList.remove("swap"); void grid.offsetWidth; grid.classList.add("swap");
    grid.querySelectorAll(".card").forEach((c, k) => {
      c.onclick = () => open(+c.dataset.i);
      c.style.setProperty("--d", (k % 3) * 0.12 + "s");
      const img = c.querySelector("img");
      if (img.complete) img.classList.add("loaded"); else img.onload = img.onerror = () => img.classList.add("loaded");
      io ? io.observe(c) : c.classList.add("in");
    });
  }

  const lb = $("#lightbox");
  let pi = 0, ii = 0;
  function open(i) { pi = i; ii = 0; show(); lb.hidden = false; document.body.style.overflow = "hidden"; }
  function close() { lb.hidden = true; document.body.style.overflow = ""; lb.querySelector(".lb-media").innerHTML = ""; }
  function show(dir) {
    const p = list[pi], it = p.items[ii];
    const media = it.type === "video" && it.src
      ? `<video src="${it.src}" poster="${it.poster || ""}" controls autoplay playsinline></video>`
      : `<img src="${it.type === "video" ? it.poster : it.src}" alt="${esc(p.alt || p.title)}">`;
    const dots = p.items.length > 1 ? `<div class="lb-dots">${p.items.map((_, k) => `<span class="${k === ii ? "on" : ""}"></span>`).join("")}</div>` : "";
    const box = lb.querySelector(".lb-media");
    box.className = "lb-media" + (dir ? (dir > 0 ? " next" : " prev") : "");
    box.innerHTML = media + dots;
    lb.querySelector(".lb-meta").textContent = [p.category, p.timestamp && new Date(p.timestamp).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })].filter(Boolean).join(" · ");
    lb.querySelector(".lb-caption").textContent = p.caption || "";
    const link = lb.querySelector(".lb-link");
    link.href = p.permalink || site.instagram || "#";
    link.textContent = it.type === "video" && !it.src ? "Watch on Instagram →" : "View on Instagram →";
  }
  function step(d) {
    const p = list[pi];
    if (ii + d >= 0 && ii + d < p.items.length) ii += d;
    else { pi = (pi + d + list.length) % list.length; ii = d > 0 ? 0 : list[pi].items.length - 1; }
    show(d);
  }
  lb.querySelector(".lb-close").onclick = close;
  lb.querySelector(".lb-prev").onclick = () => step(-1);
  lb.querySelector(".lb-next").onclick = () => step(1);
  lb.onclick = (e) => { if (e.target === lb) close(); };
  document.addEventListener("keydown", (e) => {
    if (lb.hidden) return;
    if (e.key === "Escape") close();
    if (e.key === "ArrowRight") step(1);
    if (e.key === "ArrowLeft") step(-1);
  });
  render();
})();
