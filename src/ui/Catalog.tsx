import { useState } from "react";
import { STOCK, type SpeciesGroup, type Stock } from "../core/catalog";
import { defaultSpecies, getSpecies, speciesFor } from "../core/species";
import { formatLength } from "../core/units";
import { useStore } from "../store";

const SECTIONS: { title: string; filter: (s: Stock) => boolean; group: SpeciesGroup }[] = [
  { title: "Boards (3/4\" thick)", filter: (s) => s.kind === "board" && s.nominal.startsWith("1x"), group: "board" },
  { title: "5/4 boards (1\" thick)", filter: (s) => s.nominal.startsWith("5/4"), group: "board" },
  { title: "Framing lumber", filter: (s) => s.speciesGroup === "softwood-dimensional", group: "softwood-dimensional" },
  { title: "Plywood (4' x 8')", filter: (s) => s.speciesGroup === "plywood", group: "plywood" },
  { title: "MDF (4' x 8')", filter: (s) => s.speciesGroup === "mdf", group: "mdf" },
];

export function Catalog() {
  const addPart = useStore((s) => s.addPart);
  const [species, setSpecies] = useState<Record<string, string>>({});
  const parts = useStore((s) => s.project.parts);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  return (
    <aside className="panel left">
      <h2>Add a part</h2>
      <p className="muted small">Sizes are actual: a 2x4 is 1-1/2" x 3-1/2".</p>
      {SECTIONS.map((sec, i) => {
        const options = speciesFor(sec.group);
        const key = `${sec.group}${i}`;
        const chosen = species[key] ?? defaultSpecies(sec.group);
        return (
          <section key={sec.title} className="catalog-section">
            <div className="catalog-head">
              <h3>{sec.title}</h3>
              {options.length > 1 && (
                <select
                  aria-label={`Species for ${sec.title}`}
                  value={chosen}
                  onChange={(e) => setSpecies({ ...species, [key]: e.target.value })}
                >
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="stock-grid">
              {STOCK.filter(sec.filter).map((s) => (
                <button
                  key={s.id}
                  className="stock-btn"
                  title={`${s.name}: ${formatLength(s.thickness)} x ${formatLength(s.width)} actual${
                    s.kind === "sheet" ? ", 48\" x 96\" sheet" : `, sold in ${s.lengths.map((l) => `${l / 768}'`).join(", ")}`
                  }. Adds ${getSpecies(chosen).name}.`}
                  onClick={() => addPart(s.id, { speciesId: chosen })}
                >
                  <span className="swatch" style={{ background: getSpecies(chosen).color }} />
                  {s.kind === "sheet" ? s.nominal : s.name}
                </button>
              ))}
            </div>
          </section>
        );
      })}
      <h2 className="parts-head">Parts ({parts.length})</h2>
      <ul className="part-list">
        {parts.map((p) => (
          <li key={p.id}>
            <button
              className={selection.includes(p.id) ? "selected" : ""}
              onClick={(e) => select(p.id, e.shiftKey || e.metaKey || e.ctrlKey)}
            >
              <span className="swatch" style={{ background: getSpecies(p.speciesId).color }} />
              <span className="name">{p.name}</span>
              <span className="muted small">{formatLength(p.length)}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
