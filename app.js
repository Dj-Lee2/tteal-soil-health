"use strict";

// 독립적으로 만든 표시용 수치. parts는 모래, 미사, 점토 순서다.
const samples = [
  { name: "들녘밭", values: [6.4, 28, 0.82, 23], parts: [54, 31, 15] },
  { name: "솔숲밭", values: [5.7, 41, 0.35, 34], parts: [29, 44, 27] },
  { name: "돌담밭", values: [7.2, 18, 1.24, 16], parts: [66, 22, 12] },
  { name: "너른논", values: [6.1, 32, 0.48, 39], parts: [23, 45, 32] },
  { name: "강변밭", values: [6.8, 24, 0.66, 19], parts: [58, 32, 10] },
  { name: "언덕밭", values: [6.4, 36, 1.06, 28], parts: [38, 36, 26] }
];
const metrics = [
  { name: "산도", unit: "pH", digits: 1, max: 10 },
  { name: "유기물", unit: "g/kg", digits: 0, max: 50 },
  { name: "전기전도도", unit: "dS/m", digits: 2, max: 1.5 },
  { name: "수분 함량", unit: "%", digits: 0, max: 50 }
];
const particles = ["모래", "미사", "점토"];
function compare(a, b) {
  if (a.name === b.name) throw new Error("서로 다른 시료를 고르세요.");
  return metrics.map(({ digits }, i) => {
    const left = a.values[i], right = b.values[i];
    return { left, right, delta: Number((right - left).toFixed(digits)) };
  });
}
if (typeof module !== "undefined") module.exports = { samples, metrics, compare };
if (typeof document !== "undefined") start();

function start() {
  const $ = id => document.getElementById(id);
  const a = $("base"), b = $("other");
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function drawRow({ left, right, delta }, i) {
    const { name, unit, digits, max } = metrics[i];
    const group = el("section", undefined, "measure");
    const title = el("h3", name);
    title.append(el("small", unit));
    const plot = el("div", undefined, "plot");
    [left, right].forEach((n, j) => {
      const line = el("div", undefined, "line");
      const track = el("div", undefined, "track");
      const bar = el("div", undefined, "bar");
      bar.style.width = `${n / max * 100}%`;
      track.append(bar);
      line.append(el("b", j ? "B" : "A"), track, el("strong", n.toFixed(digits)));
      plot.append(line);
    });
    const scale = el("div", undefined, "scale");
    scale.append(el("span", "0"), el("span", String(max)));
    plot.append(scale);
    const diff = el("span", (delta > 0 ? "+" : "") + delta.toFixed(digits), "diff");
    diff.prepend(el("small", "B − A "));
    if (unit === "%") diff.append("%p");
    group.append(title, plot, diff);
    return group;
  }
  function stack(sample, label) {
    const box = el("div", undefined, "sample");
    const stackBar = el("div", undefined, "stack");
    stackBar.setAttribute("aria-hidden", "true");
    const list = el("dl");
    sample.parts.forEach((n, i) => {
      const segment = el("div");
      segment.style.width = `${n}%`;
      stackBar.append(segment);
      const item = el("div");
      item.append(el("dt", particles[i]), el("dd", `${n}%`));
      list.append(item);
    });
    box.append(el("h3", `${label} · ${sample.name}`), stackBar, list);
    return box;
  }
  function addRow(parent, cells) {
    const tr = el("tr");
    cells.forEach((text, i) => {
      const heading = parent.tagName === "THEAD";
      const cell = el(heading || !i ? "th" : "td", text);
      if (heading || !i) cell.scope = heading ? "col" : "row";
      tr.append(cell);
    });
    parent.append(tr);
  }
  function render() {
    const first = samples[a.selectedIndex], second = samples[b.selectedIndex];
    for (const select of [a, b]) {
      const blocked = select === a ? b.value : a.value;
      for (const opt of select.options) opt.disabled = opt.value === blocked;
    }
    const rows = compare(first, second);
    $("bars").replaceChildren(...rows.map(drawRow));
    $("parts").replaceChildren(stack(first, "A"), stack(second, "B"));
    $("aName").textContent = `A · ${first.name}`;
    $("bName").textContent = `B · ${second.name}`;
    const header = $("cols"), body = $("rows");
    header.replaceChildren();
    body.replaceChildren();
    addRow(header, ["항목", `A ${first.name}`, `B ${second.name}`, "B − A"]);
    rows.forEach(({ left, right, delta }, i) => {
      const { name, digits, unit } = metrics[i];
      addRow(body, [`${name} (${unit})`, left.toFixed(digits), right.toFixed(digits),
        delta.toFixed(digits) + (unit === "%" ? "%p" : "")]);
    });
    particles.forEach((part, i) => {
      addRow(body, [part + " (%)", first.parts[i], second.parts[i], `${second.parts[i] - first.parts[i]}%p`]);
    });
    $("status").textContent = `A ${first.name}, B ${second.name} 비교. ` +
      rows.map(({ left, right }, i) => `${metrics[i].name} ${left}, ${right} ${metrics[i].unit}`).join(". ");
  }
  for (const select of [a, b]) {
    samples.forEach((sample, i) => select.add(new Option(sample.name, String(i))));
    select.onchange = render;
  }
  function setPair(first, second) {
    a.selectedIndex = first;
    b.selectedIndex = second;
    render();
  }
  $("swap").onclick = () => setPair(b.selectedIndex, a.selectedIndex);
  $("reset").onclick = () => { $("tableView").open = false; setPair(0, 1); };
  setPair(0, 1);
}
