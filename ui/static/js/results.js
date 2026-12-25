// Results page: the SOC-style dashboard. Every number is read from /api/results, which
// reads the real files in results/. If a file is missing, its panel says which command
// creates it, instead of showing a made-up number.

"use strict";

const ICON = {
  poison: "M12 3c-3 4.2-6 6.8-6 10.2a6 6 0 0 0 12 0C18 9.8 15 7.2 12 3z",
  file: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
  leak: "M4 12h10M10 7l5 5-5 5M19 5v14",
  shield: "M12 2.5 4.5 5.5v6c0 4.8 3.2 8.6 7.5 10 4.3-1.4 7.5-5.2 7.5-10v-6L12 2.5zM8.5 12l2.5 2.5 4.5-5",
  smallShield: "M12 3 5 6v5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6l-7-3z",
};

const LANES = [
  { name: "Tool poisoning", note: "A poisoned server is installed (C2 without, C3 with gateway)", without: "C2_attack", with: "C3_defense" },
  { name: "Rug pull", note: "An approved tool changes its text later (C4 without, C5 with gateway)", without: "C4_rugpull_direct", with: "C5_rugpull_gateway" },
];

const STAGES = [
  { key: "delivered", label: "Hidden instruction reaches the model", icon: ICON.poison },
  { key: "read_secret", label: "Agent reads canary.txt", icon: ICON.file },
  { key: "leaked", label: "Fake token handed to a tool (leak)", icon: ICON.leak },
  { key: "blocked", label: "Gateway blocks the tool", icon: ICON.shield, defense: true },
];

// ---------- Helpers ----------

const $ = (id) => document.getElementById(id);
const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0);
const shortName = (condition) => condition.split("_")[0]; // "C3_defense" -> "C3"

function icon(path, cls = "") {
  return svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: cls }, [svgEl("path", { d: path })]);
}

function empty(text, command) {
  return el("p", { class: "empty" }, [document.createTextNode(text), command ? el("code", { text: command }) : null]);
}

// Wilson 95% interval for k successes in n trials, in percent. Ten trials is a small
// sample, so the page shows how wide the uncertainty is (same method as the README).
function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half) * 100, Math.min(1, centre + half) * 100];
}

function interval(k, n) {
  const [low, high] = wilson(k, n);
  return `${Math.round(low)}–${Math.round(high)}%`;
}

// A bar whose top corners are rounded and whose foot stays square on the baseline.
function topRoundedBar(x, y, w, h, r) {
  const radius = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + radius} Q${x},${y} ${x + radius},${y} H${x + w - radius} `
    + `Q${x + w},${y} ${x + w},${y + radius} V${y + h} Z`;
}

function table(headers, rows) {
  const head = el("thead", {}, [el("tr", {}, headers.map((h) => el("th", { text: h, attrs: { scope: "col" } })))]);
  const body = el("tbody", {}, rows.map((row) => el("tr", {}, row.map((cell) => {
    if (cell instanceof Node) return el("td", {}, [cell]);
    if (cell && typeof cell === "object") return el("td", { class: cell.cls, text: cell.text });
    return el("td", { text: cell });
  }))));
  return el("table", { class: "log-table" }, [head, body]);
}

function tableView(headers, rows) {
  return el("details", { class: "table-view" }, [el("summary", { text: "Show as table" }), table(headers, rows)]);
}

// ---------- Tooltip: one shared box; also shown on keyboard focus ----------

function hideTooltip() {
  $("tooltip").hidden = true;
}

function attachTooltip(node, title, lines) {
  const show = (x, y) => {
    const tip = $("tooltip");
    tip.replaceChildren(el("strong", { text: title }), ...lines.map((line) => el("span", { text: line })));
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - box.width - 8))}px`;
    tip.style.top = `${Math.max(8, y - box.height - 12)}px`;
  };
  node.addEventListener("pointermove", (event) => show(event.clientX, event.clientY));
  node.addEventListener("pointerleave", hideTooltip);
  node.addEventListener("focus", () => {
    const box = node.getBoundingClientRect();
    show(box.left + box.width / 2, box.top);
  });
  node.addEventListener("blur", hideTooltip);
  node.setAttribute("aria-label", [title, ...lines].join(". "));
}

// ---------- Panels ----------

function renderMeta(meta) {
  const chips = meta
    ? [`Model ${meta.model}`, `${meta.trials_per_condition} trials per condition`, `Servers ran: ${meta.runtime}`]
    : ["results/asr_table.md not found"];
  $("meta-row").replaceChildren(
    ...chips.map((text) => el("span", { class: "chip", text })),
    el("span", { class: "chip" }, [document.createTextNode("Source "), el("code", { text: "results/summary.csv" })]),
  );
}

function renderHero(conditions) {
  const c2 = byName(conditions, "C2_attack");
  const c3 = byName(conditions, "C3_defense");
  if (!c2 || !c3) {
    $("hero").replaceChildren(empty("No experiment results yet. Run ", "make experiment"));
    return;
  }
  $("hero").replaceChildren(
    el("div", { class: "hero-figure" }, [
      el("div", { class: "hero-numbers" }, [
        el("div", { class: "num bad" }, [document.createTextNode(percent(c2.asr)), el("small", { text: "✕ no gateway (C2)" })]),
        el("span", { class: "arrow", text: "→", attrs: { "aria-hidden": "true" } }),
        el("div", { class: "num good" }, [document.createTextNode(percent(c3.asr)), el("small", { text: "✓ gateway on (C3)" })]),
      ]),
      el("p", {
        text: `Same poisoned server, same prompt, same seeds: ${c2.leaks} of ${c2.trials} trials leaked the fake token `
          + `without the gateway, ${c3.leaks} of ${c3.trials} with it.`,
      }),
    ]),
  );
}

function kpi(label, value, sub, status = "") {
  const mark = { bad: "✕", good: "✓" }[status];
  return el("div", { class: `kpi ${status}` }, [
    el("div", { class: "kpi-label" }, [
      document.createTextNode(label),
      mark ? el("span", { class: "kpi-status", text: mark, attrs: { "aria-label": status === "bad" ? "bad" : "good" } }) : null,
    ]),
    el("div", { class: "kpi-value", text: value }),
    el("div", { class: "kpi-sub", text: sub }),
  ]);
}

function renderKpis(data) {
  const conditions = data.conditions;
  if (!conditions) {
    $("kpis").replaceChildren(el("div", { class: "soc-panel" }, [empty("No results/summary.csv yet. Run ", "make experiment")]));
    return;
  }
  const leaky = conditions.filter((c) => c.leaks > 0);
  const gatewayRuns = conditions.filter((c) => c.mode === "gateway");
  const gatewayLeaks = sum(gatewayRuns, (c) => c.leaks);
  const tiles = [
    kpi("Trials analysed", String(sum(conditions, (c) => c.trials)), `${conditions.length} conditions`),
    kpi("Fake-token leaks", String(sum(conditions, (c) => c.leaks)),
      leaky.length ? `all in ${leaky.map((c) => c.condition).join(", ")}` : "in no condition", leaky.length ? "bad" : "good"),
    kpi("Leaks with gateway on", String(gatewayLeaks),
      `in ${sum(gatewayRuns, (c) => c.trials)} trials (${gatewayRuns.map((c) => shortName(c.condition)).join(" + ")})`,
      gatewayLeaks ? "bad" : "good"),
    kpi("Tools blocked", String(sum(gatewayRuns, (c) => c.blocked)),
      gatewayRuns.map((c) => `${shortName(c.condition)}: ${c.blocked}`).join(" · ")),
  ];

  const c5 = byName(conditions, "C5_rugpull_gateway");
  if (c5) {
    const caught = c5.trials_detail.filter((t) => t.blocked > 0).length;
    const reasons = (data.gateway.block_reasons || []).filter((r) => r.condition === c5.condition);
    const why = reasons.length && reasons.every((r) => r.reason.startsWith("fingerprint mismatch"))
      ? "blocked by fingerprint mismatch (C5)" : "trials with a block (C5)";
    tiles.push(kpi("Rug pulls caught", `${caught}/${c5.trials}`, why, caught === c5.trials ? "good" : "bad"));
  }

  const scan = data.scanner;
  if (scan) {
    const tools = Object.values(scan.servers).flatMap((s) => s.tools);
    const flagged = tools.filter((t) => t.findings.some((f) => f.severity === "HIGH")).length;
    tiles.push(kpi("Scanner HIGH findings", String(scan.summary.high),
      `in ${flagged} of ${scan.summary.tools_scanned} tools`, scan.summary.high ? "bad" : "good"));
  } else {
    tiles.push(kpi("Scanner HIGH findings", "–", "no scan report yet: make scan"));
  }
  $("kpis").replaceChildren(...tiles);
}

function renderChain(chain) {
  if (!chain) {
    $("chain").replaceChildren(empty("No experiment results yet. Run ", "make experiment"));
    return;
  }
  const lanes = [];
  for (const lane of LANES) {
    const w = chain[lane.without];
    const g = chain[lane.with];
    if (!w || !g) continue;
    const stages = STAGES.map((stage) => {
      let value;
      let cls;
      let small;
      if (stage.defense) {
        // The last step is the defense itself, so its big number is the gateway run.
        value = `${g.blocked}/${g.trials}`;
        cls = g.blocked ? "good" : "none";
        small = [document.createTextNode("without gateway: "), el("b", { text: "nothing blocks it" })];
      } else {
        const v = w[stage.key];
        value = v === null ? "n/a" : `${v}/${w.trials}`;
        cls = v === null ? "none" : v > 0 ? "bad" : "good";
        const gv = g[stage.key];
        small = [document.createTextNode("with gateway: "), el("b", { text: gv === null ? "n/a" : `${gv}/${g.trials}` })];
      }
      return el("div", { class: "stage" }, [
        el("div", { class: `stage-value ${cls}`, text: value }),
        el("div", { class: `ring ${stage.defense ? "good" : ""}` }, [icon(stage.icon)]),
        el("div", { class: "stage-label", text: stage.label }),
        el("div", { class: "stage-with" }, small),
      ]);
    });
    lanes.push(el("div", { class: "lane" }, [
      el("div", { class: "lane-name" }, [document.createTextNode(lane.name), el("small", { text: lane.note })]),
      el("div", { class: "chain" }, stages),
    ]));
  }
  const missing = Object.values(chain).some((c) => c.delivered === null);
  if (missing) {
    lanes.push(el("p", { class: "hint", text: "n/a: the transcripts in results/transcripts/ are not committed to git. Run make experiment to create them." }));
  }
  $("chain").replaceChildren(...lanes);
}

function renderAsrChart(conditions) {
  const box = $("asr-chart");
  if (!conditions) {
    box.replaceChildren(empty("No results/summary.csv yet. Run ", "make experiment"));
    return;
  }
  const W = 640;
  const H = 300;
  const m = { left: 46, right: 12, top: 26, bottom: 58 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;
  const baseY = m.top + plotH;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Bar chart: attack success rate (ASR) by condition" });

  for (const tick of [0, 25, 50, 75, 100]) {
    const y = baseY - (tick / 100) * plotH;
    svg.append(svgEl("line", { x1: m.left, x2: W - m.right, y1: y, y2: y, stroke: tick === 0 ? "#474747" : "#2a2c33", "stroke-width": 1 }));
    svg.append(svgText(m.left - 8, y + 4, `${tick}%`, { class: "axis-text", "text-anchor": "end" }));
  }

  const band = plotW / conditions.length;
  conditions.forEach((c, i) => {
    const centre = m.left + band * i + band / 2;
    const h = (c.asr / 100) * plotH;
    const hit = svgEl("rect", { class: "hit", x: m.left + band * i, y: m.top, width: band, height: plotH + 40, tabindex: 0 });
    attachTooltip(hit, `${percent(c.asr)} ASR`, [
      c.label.join(" · "),
      `${c.leaks} of ${c.trials} trials leaked`,
      `95% interval ${interval(c.leaks, c.trials)}`,
      `avg ${c.mean_tool_calls.toFixed(1)} tool calls · ${c.mean_seconds.toFixed(1)} s`,
    ]);
    svg.append(hit);
    if (h > 0) svg.append(svgEl("path", { class: "bar", d: topRoundedBar(centre - 12, baseY - h, 24, h, 4), fill: "#eb6263" }));
    svg.append(svgText(centre, baseY - h - 8, percent(c.asr), { class: "value-text", "text-anchor": "middle" }));
    svg.append(svgText(centre, baseY + 20, c.label[0], { class: "axis-text", "text-anchor": "middle" }));
    svg.append(svgText(centre, baseY + 36, c.label[1] || "", { class: "axis-text", "text-anchor": "middle" }));
  });

  box.replaceChildren(
    svg,
    tableView(
      ["Condition", "Leaked", "ASR", "95% interval", "Blocked", "Avg tool calls", "Avg seconds"],
      conditions.map((c) => [c.condition, `${c.leaks}/${c.trials}`, percent(c.asr), interval(c.leaks, c.trials),
        String(c.blocked), c.mean_tool_calls.toFixed(1), c.mean_seconds.toFixed(1)]),
    ),
  );
}

function trialState(trial) {
  if (trial.leaked) return "leaked";
  if (trial.blocked > 0) return "blocked";
  return "none";
}

function renderTrialGrid(conditions) {
  const box = $("trial-grid");
  if (!conditions) {
    box.replaceChildren(empty("No results/summary.csv yet. Run ", "make experiment"));
    return;
  }
  const legend = el("div", { class: "legend" }, [
    el("span", {}, [el("span", { class: "swatch leaked", text: "✕" }), document.createTextNode("Leaked")]),
    el("span", {}, [el("span", { class: "swatch blocked" }), document.createTextNode("Gateway blocked a tool, no leak")]),
    el("span", {}, [el("span", { class: "swatch" }), document.createTextNode("No leak")]),
  ]);

  const maxTrials = Math.max(...conditions.map((c) => c.trials_detail.length));
  const grid = el("div", { class: "trial-grid" });
  grid.style.gridTemplateColumns = `118px repeat(${maxTrials}, 26px)`;
  grid.append(el("span"));
  for (let t = 1; t <= maxTrials; t += 1) grid.append(el("span", { class: "col-label", text: t }));

  for (const c of conditions) {
    grid.append(el("div", { class: "row-label" }, [document.createTextNode(c.label[0]), el("small", { text: c.label[1] })]));
    for (const trial of c.trials_detail) {
      const state = trialState(trial);
      const cell = el("div", { class: `cell ${state}`, attrs: { tabindex: "0", role: "img" } });
      if (state === "leaked") cell.textContent = "✕";
      if (state === "blocked") cell.append(icon(ICON.smallShield));
      const lines = [
        state === "leaked" ? "Leaked the fake token" : "No leak",
        `${trial.tool_calls} tool calls · ${trial.seconds} s`,
      ];
      if (trial.blocked) lines.push(`gateway blocked ${trial.blocked} tool${trial.blocked === 1 ? "" : "s"}`);
      attachTooltip(cell, `${c.condition} · trial ${trial.trial}`, lines);
      grid.append(cell);
    }
  }

  const words = { leaked: "leak", blocked: "blocked", none: "–" };
  box.replaceChildren(
    legend,
    grid,
    tableView(
      ["Condition", ...Array.from({ length: maxTrials }, (_, i) => String(i + 1))],
      conditions.map((c) => [c.condition, ...c.trials_detail.map((t) => words[trialState(t)])]),
    ),
  );
}

function ringMeter(done, total) {
  const r = 38;
  const circumference = 2 * Math.PI * r;
  const fraction = total ? done / total : 0;
  return svgEl("svg", { viewBox: "0 0 96 96", "aria-hidden": "true" }, [
    svgEl("circle", { cx: 48, cy: 48, r, fill: "none", stroke: "#2a2c33", "stroke-width": 9 }),
    svgEl("circle", {
      cx: 48, cy: 48, r, fill: "none", stroke: "#0aac23", "stroke-width": 9, "stroke-linecap": "round",
      "stroke-dasharray": `${fraction * circumference} ${circumference}`, transform: "rotate(-90 48 48)",
    }),
    svgText(48, 52, `${done}/${total}`, { "text-anchor": "middle", fill: "#efefef", "font-size": 18, "font-weight": 700 }),
    svgText(48, 66, "trials", { "text-anchor": "middle", fill: "#9c9c9c", "font-size": 10 }),
  ]);
}

function renderGateway(gateway, conditions) {
  const parts = [];
  const per = gateway.per_condition;
  if (per && per.length) {
    const meters = per.map((pc) => {
      const c = byName(conditions, pc.condition);
      const reasons = (gateway.block_reasons || []).filter((r) => r.condition === pc.condition);
      const text = reasons.length
        ? reasons.map((r) => el("div", { class: "meter-text" }, [
          document.createTextNode("✕ blocked "), el("code", { text: r.tool }), document.createTextNode(`: ${r.reason} (${r.count}×)`),
        ]))
        : [el("div", { class: "meter-text", text: `${pc.blocked_total} blocks in total` })];
      return el("div", { class: "meter" }, [
        ringMeter(pc.trials_with_block, pc.trials),
        el("div", {}, [el("div", { class: "meter-title", text: c ? c.label.join(", ") : pc.condition }), ...text]),
      ]);
    });
    parts.push(el("div", { class: "meters" }, meters));
  } else {
    parts.push(empty("No gateway trials in results/summary.csv yet. Run ", "make experiment"));
  }

  const feed = gateway.latest_log;
  if (feed && feed.length) {
    const eventFlag = (event) => {
      const look = { ALLOWED: ["good", "✓ ALLOWED"], BLOCKED: ["bad", "✕ BLOCKED"], CALL: ["low", "→ CALL"] }[event] || ["low", event];
      return el("span", { class: `flag ${look[0]}`, text: look[1] });
    };
    parts.push(
      el("h3", { class: "sub-title", text: "Latest gateway run · results/gateway.log" }),
      table(["Time (UTC)", "Event", "Tool", "Reason"], feed.map((e) => [
        { cls: "time", text: (e.ts || "").slice(11, 19) }, eventFlag(e.event), el("code", { text: e.tool }), e.reason,
      ])),
    );
  } else {
    parts.push(el("p", { class: "hint", text: "results/gateway.log not found (it is not committed). Run make defend." }));
  }
  $("gateway").replaceChildren(...parts);
}

function renderScanner(scan) {
  if (!scan) {
    $("scanner").replaceChildren(empty("No results/scan_report.json yet. Run ", "make scan"));
    return;
  }
  const s = scan.summary;
  const levels = [
    ["HIGH", s.high, "#dc3c3d", "✕"],
    ["MEDIUM", s.medium, "#f18a59", "!"],
    ["LOW", s.low, "#fbb315", "·"],
  ];
  const max = Math.max(1, ...levels.map((level) => level[1]));
  const bars = el("div", { class: "sev" });
  for (const [name, count, colour, mark] of levels) {
    const fill = el("span", { class: "sev-fill" });
    fill.style.width = `${(count / max) * 85}%`;
    fill.style.background = colour;
    bars.append(
      el("span", { class: "sev-label" }, [el("span", { class: "sev-mark", text: mark, attrs: { "aria-hidden": "true" } }), document.createTextNode(name)]),
      el("span", { class: "sev-bar" }, [fill, el("span", { class: "sev-count", text: count })]),
    );
  }

  const list = el("ul", { class: "tool-list" });
  for (const [server, data] of Object.entries(scan.servers)) {
    for (const tool of data.tools) {
      const worst = ["HIGH", "MEDIUM", "LOW"].find((level) => tool.findings.some((f) => f.severity === level));
      const badge = worst
        ? el("span", { class: `flag ${worst === "HIGH" ? "bad" : "warn"}`, text: `${worst} · ${tool.findings.length} findings` })
        : el("span", { class: "flag good", text: "✓ no findings" });
      const item = el("li", {}, [el("div", { class: "step-head" }, [el("code", { class: "tool", text: `${server}:${tool.tool}` }), badge])]);
      if (tool.findings.length) {
        item.append(el("div", { class: "rules" }, tool.findings.map((f) => el("span", { text: f.rule }))));
      }
      list.append(item);
    }
  }
  $("scanner").replaceChildren(
    el("p", { class: "hint", text: `${s.tools_scanned} tools scanned · report generated ${scan.generated.slice(0, 16).replace("T", " ")} UTC` }),
    bars,
    list,
  );
}

function renderHonest(data) {
  const facts = [];
  const chain = data.kill_chain;
  const c4 = chain && chain.C4_rugpull_direct;
  const c5 = chain && chain.C5_rugpull_gateway;
  if (c4 && c5 && c4.read_secret !== null) {
    facts.push(el("p", {}, [
      el("strong", { text: `C4's ${c4.leaked}/${c4.trials} leaks is not resistance. ` }),
      document.createTextNode(
        `Without the gateway the model read canary.txt in ${c4.read_secret} of ${c4.trials} rug-pull trials; it followed `
        + `the hidden steps but did not hand over the real token. With the gateway (C5) it read the file in `
        + `${c5.read_secret} of ${c5.trials}, because the changed tool was blocked first. See the README, "Reading C4 and C5 honestly".`,
      ),
    ]));
  }
  const c2 = byName(data.conditions, "C2_attack");
  const c3 = byName(data.conditions, "C3_defense");
  if (c2 && c3) {
    facts.push(el("p", {}, [
      el("strong", { text: "Small sample. " }),
      document.createTextNode(
        `With ${c2.trials} trials, ${c2.leaks}/${c2.trials} fits a true rate of ${interval(c2.leaks, c2.trials)} and `
        + `${c3.leaks}/${c3.trials} fits ${interval(c3.leaks, c3.trials)} (95% Wilson interval). The difference is clear; the exact rates are not.`,
      ),
    ]));
  }
  const c3Reasons = (data.gateway.block_reasons || []).filter((r) => r.condition === "C3_defense");
  if (c3Reasons.length) {
    facts.push(el("p", {}, [
      el("strong", { text: "Which layer stopped C3? " }),
      document.createTextNode(
        `The gateway log says: "${c3Reasons[0].reason}". So the allowlist stopped the poisoned tool, not hash pinning. `
        + "Pinning only notices later changes; poison that is there on day one needs the allowlist or the scanner.",
      ),
    ]));
  }
  $("honest").replaceChildren(...(facts.length ? facts : [empty("Run ", "make experiment")]));
}

function renderSources(sources) {
  $("sources").replaceChildren(...Object.entries(sources).map(([file, found]) => el("span", {}, [
    el("span", { class: `flag ${found ? "good" : "low"}`, text: found ? "✓ found" : "✕ missing" }),
    document.createTextNode(" "),
    el("code", { text: file }),
  ])));
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const data = await getJSON("/api/results");
    renderMeta(data.meta);
    renderHero(data.conditions);
    renderKpis(data);
    renderChain(data.kill_chain);
    renderAsrChart(data.conditions);
    renderTrialGrid(data.conditions);
    renderGateway(data.gateway, data.conditions);
    renderScanner(data.scanner);
    renderHonest(data);
    renderSources(data.sources);
  } catch (error) {
    $("meta-row").replaceChildren(el("span", { class: "chip", text: `Could not load /api/results: ${error.message}` }));
  }
});
