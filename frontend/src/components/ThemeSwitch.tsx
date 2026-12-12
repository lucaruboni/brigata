import { Moon, Smartphone, Sun } from "lucide-react";
import { setThemePref, useThemePref, type ThemePref } from "../lib/theme";

const OPTIONS: { id: ThemePref; label: string; icon: typeof Sun }[] = [
  { id: "auto", label: "Automatico", icon: Smartphone },
  { id: "light", label: "Chiaro", icon: Sun },
  { id: "dark", label: "Scuro", icon: Moon },
];

/** Controllo segmentato per il tema: automatico (sistema), chiaro, scuro. */
export function ThemeSwitch() {
  const pref = useThemePref();
  return (
    <div className="tabs" role="radiogroup" aria-label="Aspetto">
      {OPTIONS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={pref === id}
          className={pref === id ? "tab active" : "tab"}
          onClick={() => setThemePref(id)}
        >
          <span className="row nowrap" style={{ justifyContent: "center", gap: 6 }}>
            <Icon size={18} aria-hidden="true" />
            {label}
          </span>
        </button>
      ))}
    </div>
  );
}
