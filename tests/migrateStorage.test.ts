import { expect, test } from "vitest";
import { migrateStorage } from "../src/io/migrateStorage";

function memoryStorage(init: Record<string, string>): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
}

test("settings saved under the old app name move to the new keys", () => {
  const s = memoryStorage({ "furnature.theme": "dark", "furnature.tools.v1": "[1]", "furniture.addGroups": "new", "furnature.addGroups": "old", other: "x" });
  migrateStorage(s);
  expect(s.getItem("furniture.theme")).toBe("dark");
  expect(s.getItem("furniture.tools.v1")).toBe("[1]");
  expect(s.getItem("furniture.addGroups")).toBe("new");
  expect(s.getItem("furnature.theme")).toBeNull();
  expect(s.getItem("other")).toBe("x");
  expect(s.length).toBe(4);
});
