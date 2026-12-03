// Pure checks for shared/camp-shirt-orders.ts. npx tsx script/_test-camp-shirt-orders.ts
import { tallyOf, sizeLines, diffTally, changeIsEmpty, changeText, shirtOrderGroup, shirtsNeededBy, totalShirts, orderDescription } from "../shared/camp-shirt-orders";
let pass = 0, fail = 0;
const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log("FAIL", m); } };
const t1 = tallyOf([
  { childId: 1, name: "Marty  Smith", size: "14 (160)" }, { childId: 1, name: "Marty Smith", size: "14 (160)" },
  { childId: 2, name: "Ethan", size: "XS" }, { childId: 3, name: "Ace", size: "8 (130)" }, { childId: 4, name: "Kai", size: "" },
]);
ok(totalShirts(t1) === 4, "one shirt per child even with two booking lines");
ok(t1["1"].name === "Marty Smith", "name spaces tidied");
const lines = sizeLines(t1);
ok(lines[0].size === "8 (130)" && lines[1].size === "14 (160)", "kids sizes smallest first");
ok(lines[2].size === "XS", "adult after kids");
ok(lines[lines.length - 1].label === "Size not given", "missing size last, never guessed");
ok(lines.reduce((s, l) => s + l.qty, 0) === 4, "lines add to the total");
const t2 = tallyOf([{ childId: 1, name: "Marty Smith", size: "12 (150)" }, { childId: 2, name: "Ethan", size: "XS" }, { childId: 5, name: "New Kid", size: "M" }]);
const d = diffTally(t1, t2);
ok(d.added.length === 1 && /New Kid/.test(d.added[0]), "added");
ok(d.removed.length === 2, "two gone");
ok(d.resized.length === 1 && /→/.test(d.resized[0]), "size change");
ok(changeIsEmpty(diffTally(t2, t2)), "no change is empty");
ok(/Added: New Kid/.test(changeText(d)), "change text");
ok(shirtOrderGroup({ shirtSize: { orderGroup: "siu-queenstown-2026" } }, 71) === "siu-queenstown-2026", "named group");
ok(shirtOrderGroup({ shirtSize: { orderGroup: "Bad Group!" } }, 71) === "program-71", "bad group name falls back");
ok(shirtOrderGroup({}, 72) === "program-72", "default group");
ok(shirtsNeededBy("2026-12-21") === "2026-12-20", "day before camp");
ok(shirtsNeededBy("2027-01-01") === "2026-12-31", "across a year");
ok(shirtsNeededBy(null) === null, "no dates no due date");
ok(/Total: 3 shirts/.test(orderDescription(["Camp A"], "21–23 Dec", t2)), "description total");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
