"use strict";
const assert = require("node:assert/strict");
const { samples, metrics, compare } = require("./app.js");

assert.equal(new Set(samples.map(s => s.name)).size, samples.length);
assert.equal(samples.length, 6);
assert.equal(metrics.length, 4);
for (const a of samples) {
  assert.throws(() => compare(a, a));
  assert.equal(a.parts.reduce((sum, n) => sum + n, 0), 100);
  assert.ok(a.parts.every(n => n > 0));
  for (const b of samples.filter(s => s !== a)) {
    const rows = compare(a, b);
    assert.equal(rows.length, metrics.length);
    rows.forEach(({ left, right, delta }, i) => {
      assert.equal(left, a.values[i]);
      assert.equal(right, b.values[i]);
      assert.ok(left > 0 && left <= metrics[i].max);
      assert.equal(delta, Number((right - left).toFixed(metrics[i].digits)));
    });
  }
}
console.log("통과: 시료 중복 방지, 입자 합계, 축 범위, 모든 방향의 차이");
