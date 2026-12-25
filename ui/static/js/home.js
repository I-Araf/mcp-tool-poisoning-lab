// Home page: the "80% -> 0%" strip under the buttons. The numbers come from
// results/summary.csv through /api/results; if there is no data yet, the strip stays hidden.

"use strict";

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const data = await getJSON("/api/results");
    const attack = byName(data.conditions, "C2_attack");
    const defense = byName(data.conditions, "C3_defense");
    if (!attack || !defense) return;
    document.getElementById("stat-attack").textContent = percent(attack.asr);
    document.getElementById("stat-defense").textContent = percent(defense.asr);
    const model = data.meta ? ` · ${data.meta.model}` : "";
    document.getElementById("stat-caption").textContent =
      `with the gateway · ${attack.leaks}/${attack.trials} vs ${defense.leaks}/${defense.trials} trials leaked${model}`;
    document.getElementById("stat-strip").hidden = false;
  } catch (error) {
    console.warn("No results to show yet:", error);
  }
});
