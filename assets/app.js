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
  $("#year").textContent = new Date().getFullYear();
  if (profile.synced_at) $("#synced").textContent = "Synced from Instagram " + new Date(profile.synced_at).toLocaleDateString();

  const hidden = new Set(cfg.hidden_ids || []);
  const forced = new Set(cfg.force_show_ids || []);
  const overrides = cfg.category_overrides || {};
  const visible = posts
    .filter((p) => forced.has(p.id) || (p.show !== false && !hidden.has(p.id)))
    .map((p) => ({ ...p, category: overrides[p.id] || p.category || "Other" }))
    .filter((p) => p.items && p.items.some((i) => i.src || i.poster));

  if (!visible.length) { $("#empty").hidden = false; return; }

  const order = cfg.categories || [];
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
        <div class="overlay"><div class="cat">${esc(p.category)}</div><div class="title">${esc(p.title)}</div></div></button>`;
    }).join("");
    $("#grid").querySelectorAll(".card").forEach((c) => (c.onclick = () => open(+c.dataset.i)));
  }

  const lb = $("#lightbox");
  let pi = 0, ii = 0;
  function open(i) { pi = i; ii = 0; show(); lb.hidden = false; document.body.style.overflow = "hidden"; }
  function close() { lb.hidden = true; document.body.style.overflow = ""; lb.querySelector(".lb-media").innerHTML = ""; }
  function show() {
    const p = list[pi], it = p.items[ii];
    const media = it.type === "video" && it.src
      ? `<video src="${it.src}" poster="${it.poster || ""}" controls autoplay playsinline></video>`
      : `<img src="${it.type === "video" ? it.poster : it.src}" alt="${esc(p.alt || p.title)}">`;
    const dots = p.items.length > 1 ? `<div class="lb-dots">${p.items.map((_, k) => `<span class="${k === ii ? "on" : ""}"></span>`).join("")}</div>` : "";
    lb.querySelector(".lb-media").innerHTML = media + dots;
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
    show();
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
