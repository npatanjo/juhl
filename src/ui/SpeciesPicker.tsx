import type { SpeciesGroup } from "../core/catalog";
import { getSpecies, SOURCE_LABEL, SPECIES, speciesFor, speciesSections } from "../core/species";
import { swatch } from "../scene/woodTextures";

/** Species dropdown grouped by kind, with a grain swatch, hardness and notes. */
export function SpeciesPicker({ group, value, onChange, all }: { group: SpeciesGroup; value: string; onChange: (id: string) => void; all?: boolean }) {
  const sp = getSpecies(value);
  const sections = speciesSections(all ? SPECIES : speciesFor(group));
  return (
    <div className="species-picker">
      <label className="field">
        Wood
        <div className="species-row">
          <img className="species-swatch" src={swatch(sp.id)} alt="" />
          <select value={value} onChange={(e) => onChange(e.target.value)}>
            {sections.map((s) => (
              <optgroup key={s.title} label={s.title}>
                {s.items.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                    {x.hardness ? ` (${x.hardness} lbf)` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </label>
      <p className="muted small species-info">
        {sp.hardness ? `Hardness ${sp.hardness.toLocaleString()} lbf (Janka). ` : ""}
        {SOURCE_LABEL[sp.source]}.{sp.notes ? ` ${sp.notes}` : ""}
      </p>
    </div>
  );
}
