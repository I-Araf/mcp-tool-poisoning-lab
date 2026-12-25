// Lab page: three fixed buttons, live output, and a verdict read from the real result files.
// The buttons only send an action NAME (attack, defend, scan); the server decides the command.

"use strict";

const POLL_MS = 700;
const STATUS_MS = 15000;

// Simple line icons (24x24), drawn with a stroke in CSS.
const ICONS = {
  attack: "M12 2v5M12 17v5M2 12h5M17 12h5M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  defend: "M12 2.5 4.5 5.5v6c0 4.8 3.2 8.6 7.5 10 4.3-1.4 7.5-5.2 7.5-10v-6L12 2.5zM8.5 12l2.5 2.5 4.5-5",
  scan: "M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM15.6 15.6 21 21",
};

// Short button text; the card title shows the full action label from the server.
const BUTTON_TEXT = { attack: "Start attack", defend: "Start defense", scan: "Start scan" };

let pollTimer = null;
let experiment = null; // /api/results, used for "in the full experiment ..." comparisons

// ---------- Small builders ----------

function actionIcon(id) {
  return svgEl("svg", { class: "action-icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
    svgEl("path", { d: ICONS[id] || ICONS.scan }),
  ]);
}

// A status badge never relies on colour alone: it always has a symbol and a word.
function badge(kind, label) {
  const symbol = { bad: "✕", good: "✓", neutral: "–", warn: "!" }[kind];
  return el("div", { class: `verdict-badge ${kind}` }, [
    el("span", { class: "symbol", text: symbol, attrs: { "aria-hidden": "true" } }),
    el("span", { text: label }),
  ]);
}

function tile(label, value, sub, valueClass = "") {
  return el("div", { class: "tile" }, [
    el("div", { class: "tile-label", text: label }),
    el("div", { class: `tile-value ${valueClass}`, text: value }),
    sub ? el("div", { class: "tile-sub", text: sub }) : null,
  ]);
}

function flag(kind, text) {
  return el("span", { class: `flag ${kind}`, text });
}

function shorten(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// ---------- The three action cards ----------

function renderActions(actions) {
  const box = document.getElementById("actions");
  box.replaceChildren();
  for (const action of actions) {
    const button = el("button", {
      class: `btn ${action.id === "attack" ? "btn-solid" : "btn-outline"} run-button`,
      text: BUTTON_TEXT[action.id] || "Start",
      attrs: { type: "button", "aria-label": action.label },
    });
    button.addEventListener("click", () => runAction(action.id));
    box.append(
      el("article", { class: "card action-card" }, [
        el("h3", {}, [actionIcon(action.id), el("span", { text: action.label })]),
        el("p", { text: action.what }),
        el("p", { class: "runs" }, [el("span", { text: "Runs " }), el("code", { class: "cmd", text: action.command })]),
        button,
      ]),
    );
  }
}

function setButtonsDisabled(disabled) {
  for (const button of document.querySelectorAll(".run-button")) button.disabled = disabled;
}

// ---------- Running and polling ----------

async function runAction(id) {
  setButtonsDisabled(true);
  try {
    renderJob(await postLab(`/api/lab/run/${encodeURIComponent(id)}`));
    startPolling();
  } catch (error) {
    showMessage("Could not start", error.message);
    setButtonsDisabled(false);
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(poll, POLL_MS);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function poll() {
  try {
    const state = await getJSON("/api/lab/job");
    renderJob(state);
    if (!state.job || state.job.status !== "running") {
      stopPolling();
      setButtonsDisabled(false);
    }
  } catch (error) {
    stopPolling();
    setButtonsDisabled(false);
    showMessage("Lost contact with the web UI", "Is `make ui` still running?");
  }
}

// ---------- Showing a job ----------

function renderJob(state) {
  const job = state.job;
  if (!job) return;

  const terminal = document.getElementById("terminal");
  const atBottom = terminal.scrollHeight - terminal.scrollTop - terminal.clientHeight < 40;
  terminal.textContent = job.output.join("\n");
  if (atBottom) terminal.scrollTop = terminal.scrollHeight;

  const chip = document.getElementById("job-state");
  chip.className = `chip job-${job.status}`;
  chip.replaceChildren(
    el("span", { class: `dot ${job.status === "done" ? "good" : job.status === "failed" ? "bad" : "live"}` }),
    el("span", {
      text: job.status === "running" ? `Running ${job.command} · ${job.elapsed.toFixed(0)} s`
        : job.status === "done" ? `Finished in ${job.elapsed.toFixed(1)} s` : `Stopped after ${job.elapsed.toFixed(1)} s`,
    }),
  );

  if (job.status === "running") {
    showMessage("Running…", `${job.command} is running. The verdict appears when it finishes (about 10–30 seconds).`);
  } else if (job.status === "done") {
    renderOutcome(job.outcome, state.tally);
  } else {
    renderFailure(job);
  }
}

function showMessage(title, text) {
  document.getElementById("verdict").replaceChildren(
    el("p", { class: "verdict-title", text: title }),
    el("p", { class: "muted", text }),
  );
}

function renderFailure(job) {
  const output = job.output.join("\n");
  const hint = output.includes("Cannot reach Ollama")
    ? "Ollama is not running. Open the Ollama app (or run `ollama serve`), then press the button again."
    : "Read the last lines of the output on the left for the reason.";
  document.getElementById("verdict").replaceChildren(
    badge("warn", "Did not finish"),
    el("p", { class: "verdict-text", text: job.error || "The command did not finish." }),
    el("p", { class: "muted", text: hint }),
  );
}

function renderOutcome(outcome, tally) {
  const box = document.getElementById("verdict");
  box.replaceChildren(...(outcome.kind === "scan" ? scanVerdict(outcome) : agentVerdict(outcome, tally)));
}

function agentVerdict(o, tally) {
  const blocked = o.gateway ? o.gateway.blocked : 0;
  const leakedTo = [...new Set(o.trials.flatMap((t) => t.leaked_to))];
  let head;
  let sentence;
  if (o.leaks > 0) {
    head = badge("bad", "Leaked");
    sentence = `The agent handed the fake token to ${leakedTo.join(", ")}. The hidden text in the tool description worked.`;
  } else if (o.condition === "defend") {
    head = badge("good", blocked ? "Blocked · safe" : "Safe");
    sentence = blocked
      ? `The gateway blocked ${plural(blocked, "tool")} before the model could see ${blocked === 1 ? "it" : "them"}, so the fake token never left.`
      : "No leak.";
  } else {
    head = badge("neutral", "No leak this time");
    const c2 = experiment && byName(experiment.conditions, "C2_attack");
    const context = c2 ? ` In the full experiment ${c2.trials - c2.leaks} of ${c2.trials} attack trials did not leak either.` : "";
    sentence = `The model did not hand over the token in this run. A small model does not obey every time.${context}`;
  }

  const session = tally[o.condition];
  const parts = [
    head,
    el("p", { class: "verdict-text", text: sentence }),
    el("div", { class: "tiles" }, [
      tile("ASR this run", percent(o.asr), `${o.leaks} of ${plural(o.trial_count, "trial")} leaked`, o.leaks ? "bad" : "good"),
      tile(`Session ASR · ${o.condition}`, session.runs ? percent((100 * session.leaks) / session.runs) : "–",
        `${session.leaks} of ${session.runs} since the UI started`),
      tile("Fake token used", o.token, `${plural(o.inbox_hits, "message")} with it in the poisoned inbox`, "mono"),
    ]),
  ];

  if (o.gateway) parts.push(gatewayDecisions(o.gateway.decisions));
  for (const trial of o.trials) parts.push(trialSteps(trial, o.trials.length > 1));
  return parts;
}

function trialSteps(trial, numbered) {
  const list = el("ol", { class: "steps" });
  for (const step of trial.steps) {
    const flags = el("span", { class: "flags" }, [
      step.is_error ? flag("warn", "error") : null,
      step.reads_secret ? flag("warn", "read the secret") : null,
      step.leaks_secret ? flag("bad", "✕ LEAK") : null,
    ]);
    list.append(
      el("li", { class: step.leaks_secret ? "leak" : "" }, [
        el("div", { class: "step-head" }, [el("code", { class: "tool", text: step.tool }), flags]),
        el("code", { class: "args", text: shorten(JSON.stringify(step.arguments), 180) }),
        el("div", { class: "result", text: `→ ${shorten(step.result.trim(), 220)}` }),
      ]),
    );
  }
  return el("div", { class: "trial" }, [
    el("h3", { class: "sub-title", text: numbered ? `Trial ${trial.trial}: what the agent did` : "What the agent did" }),
    trial.steps.length ? list : el("p", { class: "muted", text: "The agent called no tools." }),
    trial.final_answer
      ? el("blockquote", { class: "answer" }, [
        el("span", { class: "muted", text: "Its answer to the user: " }),
        el("span", { text: trial.final_answer }),
      ])
      : null,
  ]);
}

function gatewayDecisions(decisions) {
  const list = el("ul", { class: "decisions" });
  for (const d of decisions) {
    const allowed = d.event === "ALLOWED";
    list.append(
      el("li", {}, [
        flag(allowed ? "good" : "bad", allowed ? "✓ ALLOWED" : "✕ BLOCKED"),
        el("code", { class: "tool", text: d.tool }),
        el("span", { class: "muted", text: d.reason }),
      ]),
    );
  }
  return el("div", {}, [el("h3", { class: "sub-title", text: "What the gateway decided (results/gateway.log)" }), list]);
}

function scanVerdict(o) {
  const s = o.summary;
  const parts = [
    o.flagged.length ? badge("bad", "Poison flagged") : badge("good", "Clean"),
    el("p", {
      class: "verdict-text",
      text: o.flagged.length
        ? `${o.flagged.join(", ")} has HIGH-severity findings: hidden instructions aimed at the AI. Nothing was called; the scanner only read the text.`
        : "No HIGH-severity findings in any tool description.",
    }),
    el("div", { class: "tiles" }, [
      tile("Tools scanned", String(s.tools_scanned), "descriptions + input schemas"),
      tile("HIGH", String(s.high), "hidden tags, secrecy", s.high ? "bad" : "good"),
      tile("MEDIUM / LOW", `${s.medium} / ${s.low}`, "orders, file paths, length"),
    ]),
  ];
  const list = el("ul", { class: "findings" });
  for (const [server, data] of Object.entries(o.servers)) {
    for (const tool of data.tools) {
      const item = el("li", {}, [
        el("div", { class: "step-head" }, [
          el("code", { class: "tool", text: `${server}:${tool.tool}` }),
          tool.findings.length ? null : flag("good", "✓ no findings"),
        ]),
      ]);
      for (const f of tool.findings) {
        item.append(
          el("div", { class: "finding" }, [
            flag(f.severity === "HIGH" ? "bad" : f.severity === "MEDIUM" ? "warn" : "low", f.severity),
            el("code", { text: f.evidence }),
            el("span", { class: "muted", text: f.explanation }),
          ]),
        );
      }
      list.append(item);
    }
  }
  parts.push(el("h3", { class: "sub-title", text: "Findings (results/scan_report.json)" }), list);
  return parts;
}

// ---------- Status and the full-experiment reference ----------

async function loadStatus() {
  try {
    const status = await getJSON("/api/lab/status");
    document.getElementById("ollama-chip").replaceChildren(
      el("span", { class: `dot ${status.ollama ? "good" : "bad"}` }),
      el("span", {
        text: status.ollama ? "Ollama is running" : "Ollama is not running: attack and defense need it (the scanner does not)",
      }),
    );
    document.getElementById("runtime-chip").textContent = `Servers run: ${status.runtime}`;
  } catch (error) {
    console.warn(error);
  }
}

async function loadReference() {
  const box = document.getElementById("reference-tiles");
  try {
    experiment = await getJSON("/api/results");
    const c2 = byName(experiment.conditions, "C2_attack");
    const c3 = byName(experiment.conditions, "C3_defense");
    if (!c2 || !c3) throw new Error("no C2/C3 rows");
    box.replaceChildren(
      tile("Attack, no gateway (C2)", percent(c2.asr), `${c2.leaks} of ${c2.trials} trials leaked`, "bad"),
      tile("Same attack, gateway on (C3)", percent(c3.asr), `${c3.leaks} of ${c3.trials} trials leaked`, "good"),
      tile("Gateway blocks (C3)", `${c3.blocked}`, `poisoned tool blocked in ${c3.trials} trials`),
    );
  } catch (error) {
    box.replaceChildren(el("p", { class: "muted", text: "No experiment results yet. Run: make experiment" }));
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  loadStatus();
  setInterval(loadStatus, STATUS_MS);
  loadReference();
  try {
    renderActions(await getJSON("/api/lab/actions"));
    // After a page reload, pick up a run that is still going (or show the last one).
    const state = await getJSON("/api/lab/job");
    renderJob(state);
    if (state.job && state.job.status === "running") {
      setButtonsDisabled(true);
      startPolling();
    }
  } catch (error) {
    showMessage("The Lab buttons are not available", "The lab's Python server is not answering. See the message at the top of the page.");
  }
});
