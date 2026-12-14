/** Quarter-turn orientations named by where a part's own axes point. */
import { apply, mul, quarterTurn, type Mat3, type Vec3 } from "./geometry";

/** The quarter-turn orientation sending part axes where asked: pairs of [part axis, world direction]. */
export function orient(want: [Vec3, Vec3][]): Mat3 {
  for (let a = 0; a < 4; a++)
    for (let b = 0; b < 4; b++)
      for (let c = 0; c < 4; c++) {
        const m = mul(quarterTurn(1, c), mul(quarterTurn(0, b), quarterTurn(2, a)));
        if (want.every(([l, w]) => apply(m, l).every((x, i) => x === w[i]))) return m;
      }
  throw new Error("no such orientation");
}
