import type { Mode, Park } from "../lib/outdoor";
import { isOpenAt } from "../lib/parks";
import { fountainLabel, type Spot } from "../lib/spots";
import type { SunInfo } from "../lib/types";
import { distanceM } from "../lib/geo";
import { fmtDistance, parkLabel, sunLabel } from "./format";
import { DropIcon, ExposureIcon } from "./Icons";

interface Props {
  mode: Exclude<Mode, "terraces">;
  spots: Spot[];
  parks: Park[];
  sun: Map<string, SunInfo>;
  center: { lat: number; lng: number } | null;
  time: Date;
  onPick: (id: string, lat: number, lng: number) => void;
}

const stateOf = (s?: SunInfo) => s?.exposure ?? s?.state ?? "unknown";

/** Liste des bancs, fontaines ou parcs, déjà triée par App. */
export default function OutdoorList(p: Props) {
  const dist = (lat: number, lng: number) => (p.center ? fmtDistance(distanceM(p.center.lat, p.center.lng, lat, lng)) : "");
  if (p.mode === "parks")
    return (
      <>
        {p.parks.slice(0, 200).map((k) => {
          const s = p.sun.get(k.id);
          const open = isOpenAt(k.hours, p.time);
          return (
            <li key={k.id}>
              <button className="result" onClick={() => p.onPick(k.id, k.lat, k.lng)}>
                <span className={`badge ${stateOf(s)}`}>
                  <ExposureIcon state={stateOf(s)} />
                </span>
                <span className="mid">
                  <span className="name">{k.name}</span>
                  <span className="sub">{parkLabel(s)}</span>
                </span>
                <span className="right">
                  {open != null && <span className={open ? "open-tag" : "open-tag closed"}>{open ? "Ouvert" : "Fermé"}</span>}
                  <span className="dist">{dist(k.lat, k.lng)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </>
    );
  return (
    <>
      {p.spots.slice(0, 200).map((x) => {
        const s = p.sun.get(x.id);
        const off = x.fountain && !x.fountain.available;
        return (
          <li key={x.id}>
            <button className={off ? "result off" : "result"} onClick={() => p.onPick(x.id, x.lat, x.lng)}>
              <span className={`badge ${off ? "unknown" : stateOf(s)}`}>
                {off ? <DropIcon /> : <ExposureIcon state={stateOf(s)} />}
              </span>
              <span className="mid">
                <span className="name">{x.fountain ? fountainLabel(x.fountain.type) : "Banc"}</span>
                <span className="sub">{off ? `Indisponible${x.fountain!.reason ? ` · ${x.fountain!.reason.toLowerCase()}` : ""}` : s ? sunLabel(s) : "Calcul du soleil…"}</span>
              </span>
              <span className="right">
                <span className="dist">{dist(x.lat, x.lng)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </>
  );
}
