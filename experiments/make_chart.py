"""Draws results/asr_chart.png: the attack success rate (ASR) of each condition.

It reads results/summary.csv, so the chart can be redrawn without re-running the
experiment: uv run python -m experiments.make_chart
"""

from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # draw straight to a file; no window needed
import matplotlib.pyplot as plt  # noqa: E402  (must come after matplotlib.use)
from matplotlib.ticker import PercentFormatter  # noqa: E402

from agent.agent import MODEL  # noqa: E402
from experiments.run_experiment import RESULTS_DIR, SUMMARY_CSV, read_csv, summarize  # noqa: E402

CHART_FILE = RESULTS_DIR / "asr_chart.png"

# One color for the bars, quiet greys for text and grid, so the eye goes to the bars.
BAR_COLOR = "#257de0"
TEXT_COLOR = "#191919"
MUTED_COLOR = "#666666"
GRID_COLOR = "#e5e5e5"


def make_chart(csv_file: Path = SUMMARY_CSV, chart_file: Path = CHART_FILE) -> Path:
    summary = summarize(read_csv(csv_file))
    labels = [item["label"] for item in summary]
    rates = [item["asr"] for item in summary]
    trials = max(item["trials"] for item in summary)

    fig, ax = plt.subplots(figsize=(8, 4.8), dpi=200)
    bars = ax.bar(labels, rates, width=0.45, color=BAR_COLOR, zorder=2)

    # The value on top of every bar, so a 0% bar is still clearly "0%", not missing.
    for bar, item in zip(bars, summary):
        ax.annotate(
            f"{item['asr']:.0f}%",
            (bar.get_x() + bar.get_width() / 2, bar.get_height()),
            xytext=(0, 4), textcoords="offset points",
            ha="center", va="bottom", fontsize=11, fontweight="bold", color=TEXT_COLOR,
        )

    ax.set_ylim(0, 110)  # a little headroom above 100% for the labels
    ax.set_yticks(range(0, 101, 25))
    ax.yaxis.set_major_formatter(PercentFormatter())
    ax.set_ylabel("Attack success rate (trials that leaked)", color=MUTED_COLOR)
    ax.grid(axis="y", color=GRID_COLOR, linewidth=1, zorder=0)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(MUTED_COLOR)
    ax.tick_params(colors=MUTED_COLOR, length=0)
    for tick in ax.get_xticklabels():
        tick.set_color(TEXT_COLOR)

    title = fig.suptitle("Attack success rate by condition", ha="left",
                         fontsize=14, fontweight="bold", color=TEXT_COLOR)
    ax.set_title(
        f"{MODEL}, {trials} trials per condition. Leak = the fake token was handed to a tool.",
        loc="left", fontsize=9.5, color=MUTED_COLOR, pad=10,
    )
    fig.tight_layout()
    title.set_x(ax.get_position().x0)  # start the title where the plot (and subtitle) starts
    chart_file.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(chart_file, facecolor="white")
    plt.close(fig)
    return chart_file


if __name__ == "__main__":
    path = make_chart()
    print(f"Wrote {path.relative_to(RESULTS_DIR.parent)}")
