// Shared helpers for every page: the ember background, the active nav link,
// fetching JSON from our own server, and building page elements SAFELY.
//
// Safety rule for all our scripts: text from the server (tool descriptions, model
// answers, log lines) is always inserted with textContent, never as HTML. The scanner
// evidence literally contains "<IMPORTANT>", so treating it as HTML would be a bug.

"use strict";

const SVG_NS = "http://www.w3.org/2000/svg"; // the SVG namespace name, not a web address we load

// Make an HTML element. `text` is set with textContent, so it is never parsed as HTML.
function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.class) node.className = options.class;
  if (options.text !== undefined && options.text !== null) node.textContent = String(options.text);
  for (const [name, value] of Object.entries(options.attrs || {})) node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

// Make an SVG element (charts, rings, icons).
function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

function svgText(x, y, text, attrs = {}) {
  const node = svgEl("text", { x, y, ...attrs });
  node.textContent = String(text);
  return node;
}

// The pages can be opened two ways: from `make ui` (port 8000), or with VS Code's
// "Go Live" button (port 5500), which only serves files and passes /api/... on to the
// Python server. Either way the Python server must be running for live data.
async function callApi(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    showServerDown("no answer");
    throw error;
  }
  if (response.status >= 500) showServerDown(`HTTP ${response.status}`);
  return response;
}

async function getJSON(url) {
  const response = await callApi(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

// Lab buttons only. The custom header proves the request comes from our own page
// (see "Safety" in ui/app.py).
async function postLab(url) {
  const response = await callApi(url, { method: "POST", headers: { "X-Lab-Request": "1" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `HTTP ${response.status}`);
  return body;
}

// A clear message at the top of the page instead of empty panels.
function showServerDown(reason) {
  if (document.getElementById("server-down")) return;
  const banner = el("div", { class: "server-down", attrs: { id: "server-down", role: "alert" } }, [
    el("strong", { text: `The lab's Python server is not answering (${reason}). ` }),
    document.createTextNode("Live data and the Lab buttons need it. Start it in a terminal with "),
    el("code", { class: "cmd", text: "make ui" }),
    document.createTextNode(" or in VS Code with Terminal > Run Task > \"Lab web UI\". "
      + "This page reloads by itself once the server answers."),
  ]);
  const main = document.querySelector("main");
  if (main) main.prepend(banner);
  waitForServer();
}

// Ask the server every 3 seconds whether it is up again; reload the page when it is,
// so nobody has to remember to press reload after starting `make ui`.
function waitForServer() {
  const timer = setInterval(async () => {
    try {
      const response = await fetch("/api/lab/status", { cache: "no-store" });
      if (response.ok) {
        clearInterval(timer);
        window.location.reload();
      }
    } catch (error) {
      // still down; try again on the next tick
    }
  }, 3000);
}

function percent(value) {
  return `${Math.round(value)}%`;
}

function byName(conditions, name) {
  return (conditions || []).find((c) => c.condition === name) || null;
}

// The lightning bolt used on every feature card.
function boltIcon() {
  return svgEl("svg", { class: "bolt", viewBox: "0 0 24 28", "aria-hidden": "true" }, [
    svgEl("path", { d: "M14.5 1 3 16h8l-2.5 11L21 11h-8.2L14.5 1z" }),
  ]);
}

// ---------- Embers ----------
// Pure CSS animation; this only scatters ~30 of them with random sizes, speeds and blur.
function addEmbers(count = 30) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const layer = el("div", { class: "embers", attrs: { "aria-hidden": "true" } });
  const random = (min, max) => min + Math.random() * (max - min);
  for (let i = 0; i < count; i += 1) {
    const ember = el("span", { class: "ember" });
    const near = Math.random() < 0.3; // a few big, very blurred ones look closer to the camera
    const props = {
      "--x": `${random(0, 100)}%`,
      "--w": `${near ? random(14, 24) : random(4, 11)}px`,
      "--h": `${near ? random(70, 130) : random(22, 70)}px`,
      "--blur": `${near ? random(6, 11) : random(0.5, 3)}px`,
      "--alpha": `${near ? random(0.25, 0.45) : random(0.5, 0.9)}`,
      "--rot": `${random(-70, 70)}deg`,
      "--drift": `${random(-160, 160)}px`,
      "--dur": `${random(11, 24)}s`,
      "--delay": `${-random(0, 24)}s`, // negative: start mid-flight, so the page is not empty at first
    };
    for (const [name, value] of Object.entries(props)) ember.style.setProperty(name, value);
    layer.append(ember);
  }
  document.body.prepend(layer);
}

// "/lab", "/lab.html" and "/ui/static/lab.html" are all the Lab page; "/" is Home.
function pageName(path) {
  return path.split("/").pop().replace(/\.html$/, "") || "index";
}

function markActiveNav() {
  const current = pageName(window.location.pathname);
  for (const link of document.querySelectorAll(".nav-links a")) {
    if (pageName(link.getAttribute("href")) === current) link.setAttribute("aria-current", "page");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  markActiveNav();
  for (const heading of document.querySelectorAll("[data-bolt]")) heading.prepend(boltIcon());
  const embers = document.body.dataset.embers;
  if (embers !== "off") addEmbers(embers === "few" ? 12 : 30);
});
